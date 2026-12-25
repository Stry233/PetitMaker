/**
 * One file's way into the editor: it is classified, a file of another window's kind is routed to
 * that window (a redirect card, or handed straight on), blueprints (a blueprint file, a share image
 * whose code holds them, a zip of such images) go to the library and open Blueprint on them whatever
 * the surface, and a map is decoded to wait for the surface's confirmation, then installed once.
 * Several files given at once are taken as blueprints only: they land in their order with one report,
 * and every other file among them is left out. Every import surface takes its files through its own
 * `createImportFlow`, one drop or choice at a time.
 * While the map is held (`state/session/frame-pose.ts:mapHeld`) no file is taken and no decoded map installed.
 */
import { createSignal } from '../../core/base/signal';
import { inspectImportFile, type ImportChoices, type ImportInspection, type ReceivedBlueprints } from '../../io/import/file';
import { readArchive, type ArchiveRead } from '../../io/import/archive';
import { MAX_ARCHIVE_BYTES } from '../../io/save/admission/limits';
import { openThroughRepair } from './landmark-repair';
import { classifyImport, type ClassifiedImport } from '../../io/import/kind';
import { translate } from '../../i18n/context';
import { offerPicture } from '../../platform/channels/picture-offer';
import { showToast } from '../../platform/channels/toast-bus';
import { mapHeld } from '../../state/session/frame-pose';
import type { HandedImport } from '../../state/slices/shell';
import { useEditorStore } from '../../state/store';
import { reportImport } from '../editing/import-report';
import { importBlueprintFile, importBlueprints, readBlueprintFile } from '../editing/blueprint';
import { getImportFileDeps } from './import-deps';
import { mapConversation } from '../live/map-conversation';
import { declineRestoreOffer } from './restore';
import { freeNewMapTitle } from './map-library';

/** A decoded map waiting for the user's word, with the file it was read from (a map a link carried
 *  has none) and what becomes of the assistant's conversation its file carries, where it carries one. */
export interface PendingMap { inspection: Extract<ImportInspection, { status: 'ready' }>; name: string; file?: File | Blob; conversation?: 'bring' | 'unfit' }

/** What becomes of the conversation a decoded file carries: brought in with the map where the
 *  assistant reads it and the text check passes its words, else left in the file (`unfit`), which
 *  the import reports as a section that was not restored. Read before the map waits for the
 *  user's word, so the word installs the map and its conversation at once. */
async function conversationOf(inspection: Extract<ImportInspection, { status: 'ready' }>): Promise<Pick<PendingMap, 'conversation'>> {
  const carried = inspection.preview.conversation;
  const seat = mapConversation();
  if (carried === undefined || !seat) return {};
  try {
    if ('refused' in seat.read(carried)) return { conversation: 'unfit' };
    return { conversation: await seat.check(carried) === 'allowed' ? 'bring' : 'unfit' };
  } catch (err) {
    console.error('[import] the conversation a file carries could not be read', err);
    return { conversation: 'unfit' };
  }
}

/** The decoded map waiting for the user's word: its title numbered where a stored map holds it
 *  (`freeNewMapTitle`), since it opens as a map of its own, and its conversation read. */
async function pendingOf(inspection: PendingMap['inspection'], name: string, file: File | Blob): Promise<PendingMap> {
  await freeNewMapTitle(inspection.preview.state);
  return { inspection, name, file, ...await conversationOf(inspection) };
}

/** What a surface does with a file of each kind: read it itself (`read`), show the card offering the
 *  window that reads it (`card`), hand it straight to that window (`hand`), or refuse it (`refuse`). */
export interface ImportRouting {
  map: 'read' | 'card' | 'hand';
  planet: 'card' | 'hand';
  video: 'read' | 'card' | 'hand';
  unknown: 'read' | 'refuse';
  /** A picture that holds no map is first offered to the surface that takes plain pictures
   *  (`platform/channels/picture-offer.ts`), and is said to hold none only where nothing takes it. */
  plain?: 'offer';
}

/** Where a file went: to a redirect card, on to its window, refused, back to the surface as a video
 *  it reads, waiting as a decoded map, or nowhere (a refusal already reported). */
type ImportRoute =
  | { to: 'card'; redirect: HandedImport }
  | { to: 'handed' }
  | { to: 'refused' }
  | { to: 'video'; file: File }
  | { to: 'pending'; pending: PendingMap }
  | { to: 'done' };

/** Lands `sets` in the library and opens Blueprint once they landed. */
async function landBlueprints(sets: readonly ReceivedBlueprints[]): Promise<void> {
  if (sets.length > 0 && await importBlueprints(sets)) useEditorStore.getState().setEditMode({ mode: 'blueprint' });
}

/** The Import message for a zip that is not a set of pictures. */
function refuseArchive(read: Extract<ArchiveRead, { refusal: unknown }>): void {
  showToast(read.refusal === 'too-large' ? translate('import.fail_too_large', { size: MAX_ARCHIVE_BYTES / (1024 * 1024) }) : translate('import.fail_zip'), 'error');
}

/** A file met among several: blueprints it holds, the Import message refusing it, a file of another
 *  kind left out, or a zip whose pictures join the run. */
type MetAmongSeveral =
  | { as: 'blueprints'; received: ReceivedBlueprints }
  | { as: 'refused'; say: () => void; key: string }
  | { as: 'left-out' }
  | { as: 'pictures'; files: readonly { name: string; open: () => File | Blob }[] };

async function meetAmongSeveral(file: File | Blob, name: string, inZip: boolean): Promise<MetAmongSeveral> {
  const classified = await classifyImport(file, name);
  if (classified.kind === 'blueprint') {
    const read = readBlueprintFile(classified.text ?? '');
    return 'refusal' in read ? { as: 'refused', key: read.refusal, say: () => showToast(translate(read.refusal), 'error') } : { as: 'blueprints', received: read };
  }
  if (classified.kind === 'archive' && !inZip) {
    const read = await readArchive(file);
    return 'refusal' in read ? { as: 'refused', key: `zip-${read.refusal}`, say: () => refuseArchive(read) } : { as: 'pictures', files: read.pictures };
  }
  if (classified.source !== 'map-image') return { as: 'left-out' };
  const inspection = await inspectImportFile(file, name, classified);
  if (inspection.status === 'blueprints') return { as: 'blueprints', received: inspection.received };
  if (inspection.status === 'ready') return { as: 'left-out' };
  return { as: 'refused', key: JSON.stringify(inspection), say: () => reportImport(inspection) };
}

/** Takes `files` as blueprints only, in their order, a zip's pictures in its place: what they hold lands
 *  with one report, each different refusal is said once, and one message counts the files of other
 *  kinds (maps among them) left out. */
async function importSeveral(files: readonly { name: string; open: () => File | Blob }[], inZip = false): Promise<void> {
  const sets: ReceivedBlueprints[] = [];
  const refusals = new Map<string, () => void>();
  let leftOut = 0;
  const meet = async (list: readonly { name: string; open: () => File | Blob }[], zipped: boolean): Promise<void> => {
    for (const entry of list) {
      const met = await meetAmongSeveral(entry.open(), entry.name, zipped);
      if (met.as === 'blueprints') sets.push(met.received);
      else if (met.as === 'refused') { if (!refusals.has(met.key)) refusals.set(met.key, met.say); }
      else if (met.as === 'left-out') leftOut += 1;
      else await meet(met.files, true);
    }
  };
  await meet(files, inZip);
  await landBlueprints(sets);
  if (leftOut > 0) showToast(translate('import.several_left_out', { n: leftOut }), 'error');
  for (const say of refusals.values()) say();
}

/** A zip given alone: its pictures are taken as several files are. */
async function importArchive(file: File | Blob): Promise<void> {
  const read = await readArchive(file);
  if ('refusal' in read) refuseArchive(read);
  else await importSeveral(read.pictures, true);
}

/** A share image whose code may hold blueprints: decoded here whatever the surface, since only the
 *  decode tells; blueprints land, and a map is taken the way `how` says, a surface that hands maps on
 *  handing the image to Import map, which decodes it again. */
async function routeImage(file: File | Blob, name: string, classified: ClassifiedImport, how: ImportRouting['map'], plain?: ImportRouting['plain']): Promise<ImportRoute> {
  const inspection = await inspectImportFile(file, name, classified);
  if (inspection.status === 'blueprints') {
    await landBlueprints([inspection.received]);
    return { to: 'done' };
  }
  if (inspection.status !== 'ready') {
    const holdsNoMap = inspection.status === 'failed' && inspection.source === 'raster' && inspection.code === 'no-payload';
    if (!(plain === 'offer' && holdsNoMap && file instanceof File && offerPicture(file))) reportImport(inspection);
    return { to: 'done' };
  }
  if (how === 'read') return { to: 'pending', pending: await pendingOf(inspection, name, file) };
  if (!(file instanceof File)) return { to: 'done' };
  if (how === 'card') return { to: 'card', redirect: { kind: 'map', file } };
  useEditorStore.getState().handImport({ kind: 'map', file });
  return { to: 'handed' };
}

/** Classifies `file` and takes it the way `routing` says for its kind; a held map refuses every file
 *  unread. */
export async function routeImport(file: File | Blob, name: string, routing: ImportRouting): Promise<ImportRoute> {
  if (mapHeld(useEditorStore.getState())) return { to: 'refused' };
  declineRestoreOffer();
  const classified = await classifyImport(file, name);
  const { kind } = classified;
  if (kind === 'blueprint') {
    if (await importBlueprintFile(classified.text ?? '')) useEditorStore.getState().setEditMode({ mode: 'blueprint' });
    return { to: 'done' };
  }
  if (kind === 'archive') {
    await importArchive(file);
    return { to: 'done' };
  }
  if (classified.source === 'map-image') return routeImage(file, name, classified, routing.map, routing.plain);
  const how = routing[kind];
  if (how === 'card' || how === 'hand') {
    if (kind === 'unknown' || !(file instanceof File)) return { to: 'done' };
    if (how === 'card') return { to: 'card', redirect: { kind, file } };
    useEditorStore.getState().handImport({ kind, file });
    return { to: 'handed' };
  }
  if (how === 'refuse') return { to: 'refused' };
  if (kind === 'video') return file instanceof File ? { to: 'video', file } : { to: 'done' };
  const inspection = await inspectImportFile(file, name, classified);
  if (inspection.status === 'ready') return { to: 'pending', pending: await pendingOf(inspection, name, file) };
  if (inspection.status === 'blueprints') await landBlueprints([inspection.received]);
  else reportImport(inspection);
  return { to: 'done' };
}

/** Takes the files of one drop or choice: one alone as `routeImport` takes it, several as blueprints
 *  only, landing in their order with one report while every other file among them is left out with a
 *  message. A held map refuses them all unread. */
export async function routeImports(files: readonly File[], routing: ImportRouting): Promise<ImportRoute> {
  if (files.length === 1) return routeImport(files[0]!, files[0]!.name, routing);
  if (mapHeld(useEditorStore.getState())) return { to: 'refused' };
  if (files.length === 0) return { to: 'done' };
  declineRestoreOffer();
  await importSeveral(files.map((file) => ({ name: file.name, open: () => file })));
  return { to: 'done' };
}

/** Installs a confirmed map and reports how the import went, through the repair's gate: a map whose
 *  load changes what stood under a landmark waits for the visitor's choice, the open map untouched.
 *  What the file carries beside its map comes in as `pending` says, unless `choices` say otherwise.
 *  False, with nothing installed or asked, while the map is held. */
export function commitImport(pending: PendingMap, choices?: ImportChoices): boolean {
  if (mapHeld(useEditorStore.getState())) return false;
  const carried = choices ?? (pending.conversation ? { conversation: pending.conversation } : undefined);
  const { preview } = pending.inspection;
  // A terrain sheet, like a save, is a file of data rather than a picture.
  const format = preview.source === 'json' || preview.source === 'sheet' ? 'json' : 'image';
  openThroughRepair(preview.report, preview.state, () => reportImport(pending.inspection.commit(getImportFileDeps(), carried)),
    pending.file ? { kind: 'file', file: pending.file, name: pending.name, format } : { kind: 'map', state: preview.state });
  return true;
}

/** What an import surface shows of its flow. */
export interface ImportFlowState {
  /** A file is being classified or decoded. */
  busy: boolean;
  pending: PendingMap | null;
  /** A file of another window's kind, waiting on its redirect card. */
  redirect: HandedImport | null;
}

export interface ImportFlowOptions {
  routing: ImportRouting;
  /** Reads a video this surface takes itself. */
  onVideo?: (file: File) => void;
  /** A file this surface refuses. */
  onRefused?: () => void;
  /** After a decoded map was installed. */
  onCommitted?: () => void;
}

/** One import surface's file flow, as an external store the surface reads. */
export interface ImportFlow {
  /** Takes `file` the surface's way; nothing while another is being read or waits on a card. */
  take(file: File | Blob, name?: string): Promise<void>;
  /** Takes the files of one drop or choice (`routeImports`), as `take` takes one. */
  takeAll(files: readonly File[]): Promise<void>;
  /** Installs the pending map; a second press does nothing, and a held map puts it away uninstalled. */
  confirm(): void;
  /** Puts away the pending map and the redirect card. */
  dismiss(): void;
  /** Whether nothing is being read and nothing waits on a card, as of this call. */
  idle(): boolean;
  subscribe(listener: () => void): () => void;
  snapshot(): ImportFlowState;
}

const IDLE: ImportFlowState = { busy: false, pending: null, redirect: null };

export function createImportFlow({ routing, onVideo, onRefused, onCommitted }: ImportFlowOptions): ImportFlow {
  const flow = createSignal<ImportFlowState>(IDLE);
  const set = (next: Partial<ImportFlowState>): void => {
    const now = flow.get();
    const moved = { ...now, ...next };
    if (moved.busy !== now.busy || moved.pending !== now.pending || moved.redirect !== now.redirect) flow.emit(moved);
  };
  const idle = (): boolean => {
    const now = flow.get();
    return !now.busy && !now.pending && !now.redirect;
  };
  const run = async (route: () => Promise<ImportRoute>): Promise<void> => {
    if (!idle()) return;
    set({ busy: true });
    let waits: Partial<ImportFlowState> = {};
    try {
      const routed = await route();
      if (routed.to === 'card') waits = { redirect: routed.redirect };
      else if (routed.to === 'refused') onRefused?.();
      else if (routed.to === 'video') onVideo?.(routed.file);
      else if (routed.to === 'pending') waits = { pending: routed.pending };
    } finally {
      set({ ...waits, busy: false });
    }
  };
  return {
    take: (file, name = file instanceof File ? file.name : '') => run(() => routeImport(file, name, routing)),
    takeAll: (files) => run(() => routeImports(files, routing)),
    confirm() {
      const waiting = flow.get().pending;
      if (!waiting || flow.get().busy) return;
      set({ pending: null, busy: true });
      let installed = false;
      try {
        installed = commitImport(waiting);
      } finally {
        set({ busy: false });
      }
      if (installed) onCommitted?.();
    },
    dismiss: () => set({ pending: null, redirect: null }),
    idle,
    subscribe: (listener) => flow.subscribe(() => listener()),
    snapshot: () => flow.get(),
  };
}
