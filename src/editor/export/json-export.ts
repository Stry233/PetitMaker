/**
 * The save file's export from the live map: which sections the choices carry, their sizes measured
 * once over the undo entries, and the export's steps (the responsibility notice, the map check, the
 * words' check, the file written and downloaded). The window keeps its choices and the state of the
 * notice and the checks, and passes them in, and paints its busy state before a long history is
 * serialized.
 */
import type { GridState, MapNotes } from '../../core/model/types';
import type { Locale } from '../../core/model/locale';
import { isCustomTemplate } from '../../core/model/planet/planet';
import { needsTextReview, type TextPart } from '../../pipelines/moderation/facts';
import { persistedCamera } from '../../io/save/sections/camera';
import { carrying, sectionSizeFormats, writeSaveFile, type ExportJsonOptions, type SectionSizes } from '../../io/save/sections';
import { MAX_IMPORT_BYTES } from '../../io/save/admission/limits';
import { downloadBlob, downloadJSON, exportFileName, safeName } from '../../io/export/download';
import { exportableState } from '../../io/export/exportable';
import type { ExportableState } from '../../io/save/exportable-state';
import {
  exportOptionsFor, historyDepthSteps, measuringOptions, sectionAvailability, type HistoryDepth, type JsonSections,
} from '../../io/export/json-sections';
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';
import { useEditorStore } from '../../state/store';
import type { LoadedOriginal } from '../../state/slices/repair-session';
import { host } from '../host/host';
import { heldWords } from '../review/held-words';
import type { MapReview } from '../review/map-review';
import type { ReviewIssue, ReviewResult } from '../review/text-review';
import { planetNaming, shownPlanetName } from '../planet/planet-names';

export {
  estimatedTotal, initialSections, notesByteLength, sectionAvailability, sectionAvailable, sectionsReducer, RECENT_HISTORY_STEPS,
  type HistoryDepth,
} from '../../io/export/json-sections';

/** The locked layers and both views' camera poses the session section writes. */
function liveSession(): NonNullable<ExportJsonOptions['session']> {
  const state = useEditorStore.getState().gridState;
  return { lockedLayers: state ? [...state.lockedLayers] : [], camera: persistedCamera(host.camera.get2d(), host.camera.get3d()) };
}

/** The choices as the file carries them: an attributed title or description travels whatever the
 *  notes switch says. */
export function effectiveSections(chosen: JsonSections, notesLocked: boolean): JsonSections {
  return notesLocked && !chosen.notes ? { ...chosen, notes: true } : chosen;
}

/** The notes the text check must approve before they travel: none while the notes stay home. */
export function jsonReviewParts(notes: MapNotes, carried: boolean): TextPart[] {
  return carried
    ? (['title', 'description'] as const).map((field) => ({ field, text: notes[field] ?? '' })).filter((part) => needsTextReview(part.text))
    : [];
}

/** Every section's size in both formats over the live map and its undo entries, measured once; the
 *  notes are measured as they are typed. Null before a map loads. */
export function measureJsonSections(depth: HistoryDepth): { sizes: { compact: SectionSizes; pretty: SectionSizes }; historySteps: number } | null {
  const { gridState, commandExecutor, locale } = useEditorStore.getState();
  if (!gridState || !commandExecutor) return null;
  const entries = commandExecutor.getUndoEntries();
  const sizes = sectionSizeFormats(exportableState(gridState, planetNaming(locale)),
    measuringOptions({ entries, depth: historyDepthSteps(depth) }, liveSession()));
  return { sizes, historySteps: entries.length };
}

/** The name a save file of `state` downloads under: its planet and the moment of the download. */
export function saveFileName(state: GridState, locale: Locale): string {
  return exportFileName([isCustomTemplate(state.template) ? safeName(shownPlanetName(state.template, locale)) : state.template.id, Date.now()], 'json');
}

/** Downloads the save file `opts` make of `state` under `name`; a file no import would open
 *  (`writeSaveFile`) is not downloaded, and the visitor hears why. Whether it was downloaded. */
function downloadSaveFile(state: ExportableState, opts: ExportJsonOptions, name: string): boolean {
  const file = writeSaveFile(state, opts);
  if ('refused' in file) {
    showToast(translate('export.json_too_large', { size: MAX_IMPORT_BYTES / (1024 * 1024) }), 'error');
    return false;
  }
  downloadJSON(file.text, name);
  return true;
}

/** Downloads the map a load brought, unrepaired (`LoadedOriginal`): a file as it was read, else the
 *  map as a save file carrying its own notes, annotations, recipe and provenance; whether it was
 *  written. Reads nothing of the live map and leaves its exported mark alone. Run after the notice
 *  was confirmed. */
export function downloadOriginal(original: LoadedOriginal): boolean {
  try {
    if (original.kind === 'file') {
      const ext = original.format === 'json' ? 'json' : original.file.type.split('/')[1] || 'png';
      downloadBlob(original.file, original.name || exportFileName(['map', Date.now()], ext));
    } else {
      const { state } = original;
      const locale = useEditorStore.getState().locale;
      const carry = carrying('annotations', 'notes', ...(state.generation ? ['generation' as const] : []), ...(state.provenance ? ['provenance' as const] : []));
      if (!downloadSaveFile(exportableState(state, planetNaming(locale)), { carry, pretty: false }, saveFileName(state, locale))) return false;
    }
    const image = original.kind === 'file' && original.format === 'image';
    showToast(translate(image ? 'toast.exported_image' : 'toast.exported_json'), 'info');
    return true;
  } catch (e) {
    showToast(translate('toast.export_failed', { detail: e instanceof Error ? e.message : translate('error.unknown') }), 'error');
    return false;
  }
}

/** Writes and downloads the save file the choices make, raising the result's notice; whether it was
 *  written. Run after the notice was confirmed and the map check passed. */
function writeJsonExport(sections: JsonSections, notes: MapNotes | null): boolean {
  const { gridState: state, commandExecutor: executor, locale } = useEditorStore.getState();
  if (!state || !executor) return false;
  try {
    const opts = exportOptionsFor(sections, sectionAvailability(state), notes, { history: () => executor.getUndoEntries(), session: liveSession });
    if (!downloadSaveFile(exportableState(state, planetNaming(locale)), opts, saveFileName(state, locale))) return false;
    useEditorStore.getState().markExported();
    showToast(translate('toast.exported_json'), 'info');
    return true;
  } catch (e) {
    showToast(translate('toast.export_failed', { detail: e instanceof Error ? e.message : translate('error.unknown') }), 'error');
    return false;
  }
}

interface JsonExportRequest {
  sections: JsonSections;
  /** The title and description as the file carries them. */
  notes: MapNotes | null;
}

interface JsonExportHooks {
  /** Aborted once the run is overtaken: the window's choices, the map or its check changed, or the window closed. */
  signal: AbortSignal;
  /** The map check, started at once so it runs while the notice stands. */
  checkMap: () => Promise<MapReview>;
  /** Stops the map check a declined notice leaves running. */
  cancelMapCheck: () => void;
  /** The text check of the title and description the file carries. */
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  /** The responsibility notice; resolves whether it was confirmed. */
  confirmNotice: () => Promise<boolean>;
  /** Called once every check passed; resolves after the window painted its busy state. */
  begin: () => Promise<void>;
}

type JsonExportOutcome =
  /** Overtaken, declined at the notice, refused by the map check, or no map to export. */
  | { status: 'stopped' }
  /** The text check refused the words or could not run. */
  | { status: 'held'; issue: ReviewIssue }
  | { status: 'failed' }
  | { status: 'done' };

const STOPPED: JsonExportOutcome = { status: 'stopped' };

/** Exports the save file the choices make from the live map, raising the result's notices. */
export async function exportJson(request: JsonExportRequest, hooks: JsonExportHooks): Promise<JsonExportOutcome> {
  const { signal } = hooks;
  const mapCheck = hooks.checkMap().catch(() => null);
  if (!await hooks.confirmNotice() || signal.aborted) {
    hooks.cancelMapCheck();
    return STOPPED;
  }
  const mapResult = await mapCheck;
  if (!mapResult || mapResult.status === 'blocked' || signal.aborted) return STOPPED;
  const parts = jsonReviewParts(request.notes ?? {}, request.sections.notes);
  const issue = await heldWords(parts, hooks.checkText);
  if (signal.aborted) return STOPPED;
  if (issue) return { status: 'held', issue };
  const { gridState, commandExecutor } = useEditorStore.getState();
  if (!gridState || !commandExecutor) return STOPPED;
  await hooks.begin();
  if (signal.aborted) return STOPPED;
  return writeJsonExport(request.sections, request.notes) ? { status: 'done' } : { status: 'failed' };
}
