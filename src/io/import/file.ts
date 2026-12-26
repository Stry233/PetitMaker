/** Shared JSON, PetitGlyph and map-link import path. Inspection decodes without replacing the live map; callers present the returned outcomes.
 *  A share image whose code holds blueprints yields them unstored, for the library's import to file. */
import { isOwnImageExport } from '../storage/own-image-receipts';
import { parseSave, type ParsedSave } from '../save/parse';
import type { CompatibilityReport } from '../../state/session/compatibility';
import type { LandmarkClearance } from '../../tools/repair';
import { loadParsedSave, type LoadedSave } from '../save/open-save';
import { ImportError, type ImportErrorCode } from '../save/admission/import-error';
import type { ImportWarning } from '../save/import-warning';
import { MAX_IMPORT_BYTES } from '../save/admission/limits';
import { unpackConversation } from '../save/sections/conversation';
import { classifyImport, type ClassifiedImport } from './kind';
import { verifyIntegrity, type FileIntegrity } from '../save/records/manifest';
import { applyOptionalSections, type SectionRestoreDeps } from './sections-restore';
import { importFromPayload, importFromRaster } from '../share';
import { decodeMapLinkCode } from '../share/link';
import { readRasterImage } from './raster';
import { readBlob } from '../save/admission/read-blob';
import { readTerrainSheet, terrainSheetMap } from './terrain-sheet';
import { adoptInstalledPlanet, listPlanets } from '../storage/planet-library';
import type { GridState, MapNotes, MapTemplate } from '../../core/model/types';
import type { BlueprintFile } from '../blueprint/codec';

export type { ImportWarning } from '../save/import-warning';

/** The warning a load's landmark clearance reports, or none when it took nothing off. */
function clearanceWarnings(cleared: LandmarkClearance): ImportWarning[] {
  return cleared.objects + cleared.cells > 0 ? [{ kind: 'landmark-cleared', objects: cleared.objects, cells: cleared.cells }] : [];
}

/** A decoded file, not yet installed: what the confirmation shows before the map is replaced. */
export interface ImportPreview {
  /** Selects the warning order in the import UI; a link reads as a picture's code does. */
  source: 'json' | 'raster' | 'link' | 'sheet';
  state: GridState;
  notes?: MapNotes;
  warnings: ImportWarning[];
  /** What the load found under the planet's landmarks, when it found anything. */
  report?: CompatibilityReport;
  /** The assistant's conversation a map file carries, as the file holds it: unread and unchecked,
   *  for the assistant to read (`ImportFileDeps.bringConversation`). */
  conversation?: unknown;
}

/** What the confirmation chose of what a file carries beside its map. */
export interface ImportChoices {
  /** The file's assistant conversation: brought in as the opened map's (`bring`), or already found
   *  unfit to bring (`unfit`) and reported as a section that was not restored. Left out when absent. */
  conversation?: 'bring' | 'unfit';
}

/** Why a file was not read: neither a map save nor a share image, over the import limit, or refused
 *  by the reader of `source` (absent when no reader was reached). */
export type ImportRefusal =
  | { status: 'unsupported' }
  | { status: 'too-large' }
  | { status: 'failed'; code?: ImportErrorCode; source?: ImportPreview['source'] };

/** Blueprints a file or a share image brought, not yet stored: what it holds, how many objects its
 *  reader passed over as items newer than this build, and the reader's warnings. */
export interface ReceivedBlueprints { file: BlueprintFile; unknownItems: number; warnings: ImportWarning[] }

/** The result of reading a file without touching the editor; `commit` installs the decoded map, and a
 *  share image of blueprints installs nothing. */
export type ImportInspection =
  | { status: 'ready'; preview: ImportPreview; commit: (deps: ImportFileDeps, choices?: ImportChoices) => FileImportOutcome }
  | { status: 'blueprints'; received: ReceivedBlueprints }
  | ImportRefusal;

export type FileImportOutcome =
  | { status: 'imported'; source: ImportPreview['source']; warnings: ImportWarning[]; notes?: MapNotes }
  | ImportRefusal;

export interface ImportFileDeps {
  /** Installs the map with a fresh executor and rule registry. */
  loadMap: (state: GridState) => void;
  /** Read after loadMap so optional sections restore into the new executor and state. */
  getSectionDeps: () => SectionRestoreDeps;
  /** Makes a file's conversation the installed map's, after `loadMap`; whether it was brought in.
   *  Absent where the edition has no assistant, which leaves every conversation out. */
  bringConversation?: (carried: unknown) => boolean;
}

/** A decoded map ready to install: its preview, with what the load found under the landmarks and the
 *  conversation its file carries (`found`), and the commit that installs it and reports the warnings
 *  `settle` gives once the map is in. */
function readyImport(
  source: ImportPreview['source'], state: GridState, warnings: ImportWarning[],
  settle: (deps: ImportFileDeps, choices: ImportChoices) => ImportWarning[],
  found: { report: CompatibilityReport | undefined; conversation?: unknown },
): Extract<ImportInspection, { status: 'ready' }> {
  const { report, conversation } = found;
  return {
    status: 'ready',
    preview: {
      source, state, warnings, ...(state.notes ? { notes: state.notes } : {}), ...(report ? { report } : {}),
      ...(conversation !== undefined ? { conversation } : {}),
    },
    commit: (deps, choices = {}) => {
      deps.loadMap(state);
      adoptInstalledPlanet(state);
      return { status: 'imported', source, warnings: settle(deps, choices), ...(state.notes ? { notes: state.notes } : {}) };
    },
  };
}

/** Whether the conversation a file carries was chosen and did not come in: found unfit before the
 *  map opened, or refused by its reader. One the confirmation left out, or an edition without the
 *  assistant, brings nothing and reports nothing. */
function conversationDropped(carried: unknown, deps: ImportFileDeps, choices: ImportChoices): boolean {
  if (carried === undefined || !deps.bringConversation || choices.conversation === undefined) return false;
  return choices.conversation === 'unfit' || !deps.bringConversation(carried);
}

/** Reads a map save's text; text that is not JSON is a malformed save. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ImportError('malformed', 'Invalid save file: not JSON.');
  }
}

/** A map save's text read as every import of one reads it: parsed and migrated once, its integrity code checked, the
 *  map decoded and cleared under its landmarks. Throws `ImportError`. */
export function readMapSave(text: string): { parsed: ParsedSave; integrity: FileIntegrity; loaded: LoadedSave } {
  const parsed = parseSave(parseJson(text));
  // Modified exports remain importable with a warning; files without a checksum stay silent.
  const integrity = verifyIntegrity(parsed.raw);
  return { parsed, integrity, loaded: loadParsedSave(parsed) };
}

/** The planet of My planets whose id is `id`. */
const installedPlanet = (id: string): MapTemplate | undefined => listPlanets().find((entry) => entry.template.id === id)?.template;

/** Decodes without installing. What the file is comes from `classifyImportFile`'s own decision,
 *  `classified` where the caller already made it; an input the readers refuse returns a failure
 *  outcome, and anything else they throw is logged. */
export async function inspectImportFile(file: File | Blob, name: string, classified?: ClassifiedImport): Promise<ImportInspection> {
  if (file.size > MAX_IMPORT_BYTES) return { status: 'too-large' };
  let reader: ImportPreview['source'] | undefined;
  try {
    const { source, text: read } = classified ?? await classifyImport(file, name);
    if (source === 'map-save') {
      reader = 'json';
      const text = read ?? await readBlob(file, 'text');
      const { parsed, integrity, loaded: { state, cleared, historyHolds, unknownItems } } = readMapSave(text);
      const conversation = unpackConversation(parsed.file.conversation);
      return readyImport('json', state, [], (deps, choices) => {
        const sections = applyOptionalSections(parsed.file, deps.getSectionDeps(), historyHolds);
        const warnings: ImportWarning[] = sections.dropped.map((section) => ({ kind: 'dropped-section' as const, section }));
        // The conversation comes in last, once the map and its history stand.
        if (conversationDropped(conversation, deps, choices)) warnings.push({ kind: 'dropped-section', section: 'conversation' });
        if (unknownItems > 0) warnings.push({ kind: 'unknown-items', objects: unknownItems });
        warnings.push(...clearanceWarnings(cleared));
        if (integrity === 'modified') warnings.push({ kind: 'modified-after-export' });
        return warnings;
      }, { report: cleared.report, conversation });
    }

    if (source === 'map-sheet') {
      reader = 'sheet';
      const { state, cleared } = terrainSheetMap(readTerrainSheet(new Uint8Array(await readBlob(file, 'bytes'))), installedPlanet);
      const warnings = clearanceWarnings(cleared);
      return readyImport('sheet', state, warnings, () => warnings, { report: cleared.report });
    }

    if (source !== 'map-image') return { status: 'unsupported' };

    reader = 'raster';
    // An image the browser cannot decode is an ordinary refusal, not a fault.
    const raster = await readRasterImage(file).catch(() => null);
    if (!raster) return { status: 'failed', source: reader };
    let result = await importFromRaster(raster.pixels, raster.width, raster.height, {
      recoverPixels: async () => (await readRasterImage(file)).pixels,
    });
    // A picture read smaller than this device reads one at most, whose code was found and could not
    // be read, is read once more at that size.
    if (!result.ok && raster.larger && (result.error.code === 'decode-failed' || result.error.code === 'downscaled')) {
      const larger = await raster.larger().catch(() => null);
      if (larger) {
        const again = await importFromRaster(larger.pixels, larger.width, larger.height, {
          recoverPixels: async () => (await raster.larger!()).pixels,
        });
        if (again.ok) result = again;
      }
    }
    // A file with a colour profile may store its samples in another colour space than the code was
    // drawn in, as a wide-gamut screenshot does; the browser's conversion back is then the reading.
    if (!result.ok && raster.asShown && (result.error.code === 'decode-failed' || result.error.code === 'no-payload')) {
      const shown = await raster.asShown().catch(() => null);
      if (shown) {
        const again = await importFromRaster(shown.pixels, shown.width, shown.height, {
          recoverPixels: async () => (await raster.asShown!()).pixels,
        });
        if (again.ok) result = again;
      }
    }
    if (!result.ok) {
      // A picture this reader drew smaller says nothing of how the file was sent.
      const code = result.error.code === 'downscaled' && raster.scaled ? 'decode-failed' : result.error.code;
      return { status: 'failed', code, source: reader };
    }
    if (result.kind === 'blueprints') return { status: 'blueprints', received: { file: result.file, unknownItems: result.unknownItems, warnings: result.warnings } };
    if (result.state.imageAttribution && await isOwnImageExport(result.state)) delete result.state.imageAttribution;
    const warnings: ImportWarning[] = [...result.warnings];
    if (result.cleared) warnings.push(...clearanceWarnings(result.cleared));
    return readyImport('raster', result.state, warnings, () => warnings, { report: result.cleared?.report });
  } catch (e) {
    if (e instanceof ImportError) return { status: 'failed', code: e.code, ...(reader ? { source: reader } : {}) };
    console.error('[import] unexpected failure', e);
    return { status: 'failed', ...(reader ? { source: reader } : {}) };
  }
}

/** Decodes the map a link's code carries, without installing it. */
export async function inspectMapLink(code: string): Promise<Exclude<ImportInspection, { status: 'blueprints' }>> {
  const payload = decodeMapLinkCode(code);
  if (!payload) return { status: 'failed', code: 'malformed', source: 'link' };
  try {
    const result = await importFromPayload(payload);
    if (!result.ok) return { status: 'failed', code: result.error.code, source: 'link' };
    // Links carry maps only; a blueprint set's payload is not a map link.
    if (result.kind === 'blueprints') return { status: 'failed', code: 'malformed', source: 'link' };
    const warnings: ImportWarning[] = [...result.warnings];
    if (result.cleared) warnings.push(...clearanceWarnings(result.cleared));
    return readyImport('link', result.state, warnings, () => warnings, { report: result.cleared?.report });
  } catch (e) {
    if (e instanceof ImportError) return { status: 'failed', code: e.code, source: 'link' };
    console.error('[import] unexpected link failure', e);
    return { status: 'failed', source: 'link' };
  }
}

/** Inspect and install in one step, for callers that need no confirmation; a share image of
 *  blueprints holds no map to install. */
export async function importFile(file: File | Blob, name: string, deps: ImportFileDeps): Promise<FileImportOutcome> {
  const inspection = await inspectImportFile(file, name);
  if (inspection.status === 'blueprints') return { status: 'failed', code: 'no-payload', source: 'raster' };
  return inspection.status === 'ready' ? inspection.commit(deps) : inspection;
}
