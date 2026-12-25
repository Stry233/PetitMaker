/**
 * The save file's export from the live map: which sections the choices carry, their sizes measured
 * once over the undo entries, and the export's steps (the responsibility notice, the map check, the
 * words' check, the file written and downloaded). The window keeps its choices and the state of the
 * notice and the checks, and passes them in, and paints its busy state before a long history is
 * serialized.
 */
import type { GridState, MapNotes } from '../../core/model/types';
import type { Locale } from '../../core/model/locale';
import { needsTextReview, type TextPart } from '../../pipelines/moderation/facts';
import { persistedCamera } from '../../io/save/sections/camera';
import { carrying, historySizeFormats, sectionSizeFormats, writeSaveFile, type ExportJsonOptions, type SectionSizes } from '../../io/save/sections';
import { MAX_IMPORT_BYTES } from '../../io/save/admission/limits';
import { MAX_CONVERSATION_BYTES } from '../../io/save/sections/conversation';
import { downloadBlob, downloadJSON, downloadsReach, exportFileName } from '../../io/export/download';
import { exportableState } from '../../io/export/exportable';
import type { ExportableState } from '../../io/save/exportable-state';
import {
  exportOptionsFor, historyDepthSteps, initialSections, measuringOptions, RECENT_HISTORY_STEPS, sectionAvailability as availabilityOf,
  type HistoryDepth, type HistorySizes, type JsonSections,
} from '../../io/export/json-sections';
import { mapConversation, type CarriedFit } from '../live/map-conversation';
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';
import { useEditorStore } from '../../state/store';
import type { LoadedOriginal } from '../../state/slices/repair-session';
import { host } from '../host/host';
import { heldWords } from '../review/held-words';
import { downloadedNotice, fileHeldBack } from './delivery/place-delivery';
import { tellMapDownload } from './delivery/map-download-notice';
import type { MapReview } from '../review/map-review';
import type { ReviewIssue, ReviewResult } from '../review/text-review';
import { planetNaming } from '../planet/planet-names';
import { mapFileName } from './map-file-name';
import { noteAttribution } from '../../state/map/notes-attribution';
import { clampNotes } from '../../core/model/notes';
import type { ShareRange } from '../../state/slices/shell';
import { pictureRange } from './picture/picture-range';

export {
  estimatedTotal, fittedSections, initialSections, mapHasNotes, notesByteLength, sectionAvailable, sectionsReducer, sizeFit, RECENT_HISTORY_STEPS,
  type HistoryDepth, type HistorySizes,
} from '../../io/export/json-sections';

/** The most a map file may be, in MiB, as a row that does not fit says it. */
export const MAP_FILE_LIMIT_MB = MAX_IMPORT_BYTES / (1024 * 1024);

/** The most a conversation may be as text in a file, in MiB, as its row says it. */
export const CONVERSATION_LIMIT_MB = MAX_CONVERSATION_BYTES / (1024 * 1024);

/** Whether the edition's assistant is on the page, so a save file may carry its conversation at all. */
export function conversationOffered(): boolean {
  return mapConversation() !== null;
}

/** Whether the session lists jobs that no file of the open map carries, since it is unknown which
 *  map they were given on (`MapConversation.unplaced`). */
export function conversationLeavesOut(): boolean {
  return mapConversation()?.unplaced() ?? false;
}

/** Whether a file may carry the open map's conversation, or why not (`MapConversation.fits`); it
 *  fits where there is no assistant or no conversation, and is unchecked where the reading fails. */
export function conversationFits(): Promise<CarriedFit> {
  return mapConversation()?.fits().catch((err: unknown): CarriedFit => {
    console.error('[export] the conversation could not be checked for the file', err);
    return 'unchecked';
  }) ?? Promise.resolve('fits');
}

/** The assistant's conversation of the open map as a file carries it, for a window that measures
 *  it; none without the assistant or a conversation. */
function liveConversation(): NonNullable<ExportJsonOptions['conversation']> | null {
  return mapConversation()?.current() ?? null;
}

/** The conversation a file writes: the newest record the text check passed (`MapConversation.passed`). */
function passedConversation(): NonNullable<ExportJsonOptions['conversation']> | null {
  return mapConversation()?.passed() ?? null;
}

/** Lets go of the conversation read for the window that measured and checked it, as it closes. */
export function releaseConversation(): void {
  mapConversation()?.release();
}

/** Whether the choices put the open map's conversation in the file. */
const carriesConversation = (sections: JsonSections): boolean => sections.conversation && (mapConversation()?.holds() ?? false);

/** Which optional sections the open map can carry: what `state` holds, and whether the assistant
 *  keeps a conversation with it. */
export function sectionAvailability(state: Parameters<typeof availabilityOf>[0]): ReturnType<typeof availabilityOf> {
  return availabilityOf(state, mapConversation()?.holds() ?? false);
}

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

/** What a window measures as it opens: every section's size in both formats over the live map and
 *  its undo entries, the history at each depth, and how many steps it holds. */
export interface MeasuredSections {
  sizes: { compact: SectionSizes; pretty: SectionSizes };
  history: { compact: HistorySizes; pretty: HistorySizes };
  historySteps: number;
}

/** Measures the file's parts once (`MeasuredSections`); the notes are measured as they are typed.
 *  Null before a map loads. */
export function measureJsonSections(): MeasuredSections | null {
  const { gridState, commandExecutor, locale } = useEditorStore.getState();
  if (!gridState || !commandExecutor) return null;
  const entries = commandExecutor.getUndoEntries();
  const options = (depth: HistoryDepth) => measuringOptions({ entries, depth: historyDepthSteps(depth) }, liveSession(), liveConversation() ?? undefined);
  const sizes = sectionSizeFormats(exportableState(gridState, planetNaming(locale)), options('all'));
  // The recent steps are all of them where the history holds no more.
  const recent = entries.length > RECENT_HISTORY_STEPS ? historySizeFormats(options('recent')) : { compact: sizes.compact.history, pretty: sizes.pretty.history };
  return {
    sizes,
    history: { compact: { all: sizes.compact.history, recent: recent.compact }, pretty: { all: sizes.pretty.history, recent: recent.pretty } },
    historySteps: entries.length,
  };
}

/** The name a save file of `state` downloads under (`map-file-name.ts`). */
export function saveFileName(state: GridState, locale: Locale): string {
  return mapFileName(state, { kind: 'map' }, locale);
}

/** Downloads the save file `opts` make of `state` under `name`; a file no import would open
 *  (`writeSaveFile`) is not downloaded, and the visitor hears why. Whether it was downloaded, or
 *  that its conversation is past the size one may have in a file, which a notice does not say. */
function downloadSaveFile(state: ExportableState, opts: ExportJsonOptions, name: string): boolean | 'conversation-too-long' {
  const file = writeSaveFile(state, opts);
  if ('refused' in file) {
    // A conversation past its own size is told on its row, which keeps its switch off: no notice here.
    if (file.refused === 'conversation-too-long') return file.refused;
    showToast(translate('export.json_too_large', { size: MAP_FILE_LIMIT_MB }), 'error');
    return false;
  }
  if (!downloadsReach()) return false;
  downloadJSON(file.text, name);
  return true;
}

/** Downloads the save file of `state`, a map that is not the live one, as Save and share writes a
 *  map file: what may leave the browser of it (`io/export/exportable.ts`), with its annotations,
 *  recipe and provenance, and its title and description where `notes`, under a map file's name and
 *  within the size an import reads; no undo steps and nothing an autosave marks. Whether it was written. */
function downloadMapAsSaved(state: GridState, notes: boolean): boolean {
  const locale = useEditorStore.getState().locale;
  return downloadSaveFile(exportableState(state, planetNaming(locale)), savedOptions(state, notes), saveFileName(state, locale)) === true;
}

/** What a map file written as Save and share writes one carries (`downloadMapAsSaved`). */
function savedOptions(state: GridState, notes: boolean): ExportJsonOptions {
  const carry = carrying('annotations', ...(notes ? ['notes' as const] : []), ...(state.generation ? ['generation' as const] : []), ...(state.provenance ? ['provenance' as const] : []));
  return { carry, pretty: false };
}

/** The choices Export's window opens with for the live map (`initialSections`), and the title and description it carries. */
function openingChoices(state: GridState): { sections: JsonSections; notes: MapNotes | null } {
  const attribution = noteAttribution(state);
  const notes = clampNotes(attribution.notes) ?? null;
  return { sections: effectiveSections(initialSections(sectionAvailability(state), notes !== null), attribution.locked), notes };
}

/** The map a file of `range` is written from: the live map for the whole of it, else the map holding only the range,
 *  as a Share Image of that range carries it (`picture/picture-range.ts`); null without a map, `invalid` where the
 *  labels name no range. */
function rangeSource(range: ShareRange | undefined): { state: GridState; whole: boolean } | 'invalid' | null {
  const state = useEditorStore.getState().gridState;
  if (!state) return null;
  const ranged = range ? pictureRange(state, range) : { kind: 'whole' as const };
  if (ranged.kind === 'invalid') return 'invalid';
  return ranged.kind === 'range' ? { state: ranged.range.map, whole: false } : { state, whole: true };
}

/** The title and description the text check reads before `openingExportText` goes out. */
export function openingExportWords(state: GridState): TextPart[] {
  const { sections, notes } = openingChoices(state);
  return jsonReviewParts(notes ?? {}, sections.notes);
}

/** The text of the save file Export writes of the live map with the choices its window opens with, or that it would
 *  be past the size an import reads; null before a map loads. With a range chosen (`part`), the file is of the map
 *  holding only that range, without the step history and the generator settings, which were of the whole map; `invalid`
 *  where its labels name no range. */
export function openingExportText(range?: ShareRange): { text: string } | { refused: string } | 'invalid' | null {
  const { commandExecutor: executor, locale } = useEditorStore.getState();
  const source = rangeSource(range);
  if (source === 'invalid') return source;
  if (!source || !executor) return null;
  const { state, whole } = source;
  const { sections, notes } = openingChoices(state);
  const opts = exportOptionsFor(whole ? sections : { ...sections, history: false, generation: false }, sectionAvailability(state), notes, {
    history: () => executor.getUndoEntries(), session: liveSession, conversation: () => null,
  });
  return writeSaveFile(exportableState(state, planetNaming(locale)), opts);
}

/** Downloads `state`, a stored map read and never opened, as a map file, and raises the result's
 *  notice: `notes` says whether its title and description passed the words' check and travel.
 *  Whether it was written; a file past the import's size is not, and the visitor hears why. */
export function downloadUnopenedMap(state: GridState, notes: boolean): boolean {
  try {
    if (!downloadMapAsSaved(state, notes)) return false;
    showToast(downloadedNotice(translate('toast.exported_json')), 'info');
    return true;
  } catch (e) {
    showToast(translate('toast.export_failed', { detail: e instanceof Error ? e.message : translate('error.unknown') }), 'error');
    return false;
  }
}

/** Downloads the map a load brought, unrepaired (`LoadedOriginal`): a file as it was read, else the
 *  map as a save file carrying its own notes, annotations, recipe and provenance; whether it was
 *  written. Reads nothing of the live map and leaves its exported mark alone. Run after the notice
 *  was confirmed. */
export function downloadOriginal(original: LoadedOriginal): boolean {
  if (fileHeldBack()) return false;
  try {
    if (original.kind === 'file') {
      const ext = original.format === 'json' ? 'json' : original.file.type.split('/')[1] || 'png';
      downloadBlob(original.file, original.name || exportFileName(['map', Date.now()], ext));
    } else if (!downloadMapAsSaved(original.state, true)) return false;
    const image = original.kind === 'file' && original.format === 'image';
    showToast(downloadedNotice(translate(image ? 'toast.exported_image' : 'toast.exported_json')), 'info');
    return true;
  } catch (e) {
    showToast(translate('toast.export_failed', { detail: e instanceof Error ? e.message : translate('error.unknown') }), 'error');
    return false;
  }
}

/** Writes and downloads the save file the choices make, with `conversation` where they carry one
 *  (a record the text check passed), raising the result's notice; whether it was written, or that
 *  its conversation is past the size one may have in a file. Run after the notice was confirmed
 *  and the map check passed. */
function writeJsonExport(sections: JsonSections, notes: MapNotes | null, conversation: ExportJsonOptions['conversation'] | null): boolean | 'conversation-too-long' {
  const { gridState: state, commandExecutor: executor, locale } = useEditorStore.getState();
  if (!state || !executor) return false;
  try {
    const opts = exportOptionsFor(sections, sectionAvailability(state), notes, {
      history: () => executor.getUndoEntries(), session: liveSession, conversation: () => conversation,
    });
    const written = downloadSaveFile(exportableState(state, planetNaming(locale)), opts, saveFileName(state, locale));
    if (written !== true) return written;
    useEditorStore.getState().markExported();
    tellMapDownload(translate('toast.exported_json'), { notes: sections.notes, annotations: sections.annotations });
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
  /** Overtaken, declined at the notice, refused by the map check, or no map to export; or the
   *  conversation the choices carry may not be in a file, for the reason `conversation` names,
   *  which its row says. */
  | { status: 'stopped'; conversation?: Exclude<CarriedFit, 'fits'> }
  /** The text check refused the words or could not run. */
  | { status: 'held'; issue: ReviewIssue }
  | { status: 'failed' }
  | { status: 'done' };

const STOPPED: JsonExportOutcome = { status: 'stopped' };

/** Exports the save file the choices make from the live map, raising the result's notices. */
export async function exportJson(request: JsonExportRequest, hooks: JsonExportHooks): Promise<JsonExportOutcome> {
  if (fileHeldBack()) return STOPPED;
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
  // Last before the file is written, the conversation is checked once as it stands now. What a job
  // adds while that check runs is in no file of this press: the file takes the newest record the
  // check passed, and no word it did not read.
  let conversation: ExportJsonOptions['conversation'] | null = null;
  if (carriesConversation(request.sections)) {
    let fit = await conversationFits();
    if (signal.aborted) return STOPPED;
    // Another session took the place of the one that was read (the record that passed is no longer
    // the open map's): its conversation is read once, as one a job added to is.
    if (fit === 'fits' && passedConversation() === null && carriesConversation(request.sections)) {
      fit = await conversationFits();
      if (signal.aborted) return STOPPED;
    }
    if (fit !== 'fits') return { status: 'stopped', conversation: fit };
    conversation = passedConversation();
    // Replaced again while that was read: what stands now was not read, so it is not written.
    if (conversation === null && carriesConversation(request.sections)) return { status: 'stopped', conversation: 'unchecked' };
  }
  const written = writeJsonExport(request.sections, request.notes, conversation);
  // The writer holds a conversation to the size the check holds it to; its row says so.
  if (written === 'conversation-too-long') return { status: 'stopped', conversation: 'too-long' };
  return written ? { status: 'done' } : { status: 'failed' };
}
