/** Raster-first import: decodes the visible code band, verifies it, and reads what it carries: a map,
 *  loaded through the save-file loader, or a blueprint set, admitted by the blueprint file's rules. */
import { captureImageAttribution } from '../save/sections/image-attribution';
import { clampNotes } from '../../core/model/notes';
import { admitDesignNotes } from '../save/admission/design-notes';
import type { GridState } from '../../core/model/types';
import { parseSave } from '../save/parse';
import type { LandmarkClearance } from '../../tools/repair';
import { loadParsedSave } from '../save/open-save';
import { upgradeLandmarks } from '../../core/model/planet/planet';
import { resolveTemplate } from '../../config/maps/resolve';
import { ImportError } from '../save/admission/import-error';
import type { ImportWarning } from '../save/import-warning';
import { decodeGlyphAsync, type PixelOwnership } from './glyph/decode-async';
import { decodeMapPayload, type ProvenanceInfo } from './codec/payload';
import { isGenerationConfig } from '../save/sections/generation-record';
import { toSaveFile } from '../save/canonical';
import { catalogDriftWarnings, importDriftWarnings } from './validate';
import { decodeBlueprintPayload, isBlueprintPayload } from './codec/blueprint-payload';
import type { BlueprintFile } from '../blueprint/codec';

export interface MapImport { ok: true; kind: 'map'; state: GridState; warnings: ImportWarning[]; provenance: ProvenanceInfo; cleared?: LandmarkClearance }
/** A blueprint set code: its records as a version 2 blueprint file holds them, and how many objects
 *  were passed over because their item is newer than this build. Nothing is stored yet. */
export interface BlueprintSetImport { ok: true; kind: 'blueprints'; file: BlueprintFile; unknownItems: number; warnings: ImportWarning[]; provenance: ProvenanceInfo }
export interface ImportFailure { ok: false; error: ImportError }
/** What a share code carries, decided by its frame byte alone, so a code is never read as the other kind. */
export type ImportResult = MapImport | BlueprintSetImport | ImportFailure;

/** The refusal for each way a share image yields no payload. */
const GLYPH_REFUSALS = {
  nothing: () => new ImportError('no-payload', 'No share code found in this image.'),
  damaged: () => new ImportError('decode-failed', 'The share code in this image could not be recovered.'),
  shrunk: () => new ImportError('downscaled', 'The share code in this image was shrunk below any export size and could not be recovered.'),
  newer: () => new ImportError('future-version', 'The share code in this image was written by a newer build.'),
} as const;

export async function importFromRaster(rgba: Uint8Array, width: number, height: number, ownership?: PixelOwnership): Promise<ImportResult> {
  try {
    const read = await decodeGlyphAsync(rgba, width, height, ownership);
    if (!read.payload) return { ok: false, error: GLYPH_REFUSALS[read.found]() };
    return await importFromPayload(read.payload);
  } catch (e) {
    // Anything but a reader's refusal is a fault, left to the caller to log.
    if (e instanceof ImportError) return { ok: false, error: e };
    throw e;
  }
}

/** What a share code's payload carries, however the payload travelled: a picture's band or a link. */
export async function importFromPayload(payload: Uint8Array): Promise<ImportResult> {
  try {
    if (isBlueprintPayload(payload)) {
      const set = await decodeBlueprintPayload(payload);
      return { ok: true, kind: 'blueprints', file: set.file, unknownItems: set.unknownItems, warnings: catalogDriftWarnings(set), provenance: set.provenance };
    }
    const dec = await decodeMapPayload(payload); // throws corrupt / future-version / decode-failed
    // A carried planet's landmarks take the profile's footprints, and the map the planet's new id.
    const planet = dec.template && upgradeLandmarks(dec.template);
    const templateId = planet ? planet.id : dec.canonical.templateId;
    const save = toSaveFile({ ...dec.canonical, templateId }, dec.annotations, dec.footprints);
    const { state, cleared } = loadParsedSave(parseSave(save, { template: resolveTemplate(templateId, planet) }));
    if (isGenerationConfig(dec.generation)) state.generation = dec.generation;
    state.notes = dec.notes ?? clampNotes({ title: dec.provenance.title });
    const designNotes = admitDesignNotes(dec.designNotes);
    if (designNotes) state.designNotes = designNotes;
    if (!dec.provenance.aiUsed && !dec.provenance.proceduralUsed) {
      state.imageAttribution = captureImageAttribution(state);
    }
    // The compact frame-level provenance flags seed disclosure after import; per-cell provenance
    // is not part of the PetitGlyph payload.
    if (state.provenance) {
      if (dec.provenance.aiUsed) state.provenance.session.aiWritesUsed = true;
      if (dec.provenance.proceduralUsed) state.provenance.session.proceduralRuns = Math.max(1, state.provenance.session.proceduralRuns);
      state.provenance.summary = null;
    }
    const warnings = importDriftWarnings(state.template, dec);
    return { ok: true, kind: 'map', state, warnings, provenance: dec.provenance, cleared };
  } catch (e) {
    // Anything but a reader's refusal is a fault, left to the caller to log.
    if (e instanceof ImportError) return { ok: false, error: e };
    throw e;
  }
}
