/**
 * The map this browser saved, coming back: the offer a page's start stands for the map the tab
 * would otherwise open by itself, every way of declining it, the visitor setting to work, which
 * declines it (a surface they chose, as ui publishes, or their first edit), the clock after which
 * the offer on screen resumes by itself, and a stored map opening in the tab, for the offer's
 * Resume and for the library alike. The map the tab had is saved first and stays stored; the map
 * that opens comes through the landmark repair's gate and is the tab's from the moment it installs,
 * which is reported to whoever keeps something with the map (the assistant's session of it).
 */
import { readRestorableAutosave } from '../../io/storage/autosave';
import { openingReadNote, type OpeningReadNote } from '../../io/storage/facts';
import { translate } from '../../i18n/context';
import { showToast } from '../../platform/channels/toast-bus';
import { unleftVisits } from '../../platform/device/tab/visit-mark';
import { readStoredSave, type RestoredAutosave } from '../../io/storage/stored-save';
import { createSignal } from '../../core/base/signal';
import { adoptInstalledPlanet } from '../../io/storage/planet-library';
import { mapHeld } from '../../state/session/frame-pose';
import { useEditorStore } from '../../state/store';
import { host } from '../host/host';
import { loadMap } from '../operations/map';
import { storedMapPort } from '../live/context';
import { autosave } from '../live/autosave';
import { mapNotKept, saveMapBeingLeft } from '../live/leave-map';
import { liveMaps, liveTabMap, subscribeOtherTabs } from '../live/tab-map';
import { openThroughRepair } from './landmark-repair';
import { saveFileName } from '../export/json-export';
import { announceArrival } from './arrival';
import { keptPicture } from './map-library';
import { createRestoreClock, type RestoreDeadline } from './restore-clock';
import { sayHanded, sayUnread, sayUnstored } from './stored-map-notices';
import { watchFirstEdit, watchVisitorEngaged } from './visitor-engaged';
import type { LoadedOriginal } from '../../state/slices/repair-session';

/** The page's one standing offer, null once declined or taken. */
let offer: RestoredAutosave | null = null;
const offerMoved = createSignal();
/** The edition's own part of a decline: the assistant's session on the page goes with it. */
let onDeclined: (() => void) | null = null;

/** Ends the standing offer's watch for the visitor setting to work. */
let stopEngagedWatch = (): void => {};

/** Whether the standing offer only waits for an answer, as one stood again after its resume was
 *  cancelled does: its clock never runs, so it does not ask the cancelled question again by itself. */
let answerOnly = false;

/** Sets the page's offer and starts or ends what stands with it: its clock, whole again for a new
 *  offer and never running for one that only `waits`, and the watch that declines it once the
 *  visitor sets to work. */
function setOffer(next: RestoredAutosave | null, waits = false): void {
  offer = next;
  if (!next) {
    offerTakesOver = false;
    offeredElsewhere = false;
  }
  if (offeredRead && offeredRead.opened !== next) offeredRead = null;
  answerOnly = waits;
  if (!next && afterUnleft === 'offer') setAfterUnleft(null);
  stopEngagedWatch();
  stopEngagedWatch = () => {};
  settleDeadline(next !== null);
  offerMoved.emit();
  if (next) stopEngagedWatch = watchVisitorEngaged(declineRestoreOffer);
}

/** What the start could not read of what was stored (`io/storage/facts.ts:openingReadNote`): told in
 *  the offer's own line while the offer stands, and where none stands by Welcome back alone, with no
 *  picture, until it is dismissed or the visitor sets to work. */
let readNote: OpeningReadNote | null = null;
/** Whether the note stands alone, as Welcome back with nothing to continue. */
let noteAlone = false;

/** The start's note of what could not be read: the offer's line in place of its own while the offer
 *  stands, or Welcome back's alone; null once the offer or the note is answered. */
export function restoreReadNote(): OpeningReadNote | null {
  if (noteAlone) return readNote;
  return offer ? readNote : null;
}

/** Whether Welcome back stands with the read note alone, nothing to continue. */
export function restoreNoteAlone(): boolean {
  return noteAlone && offer === null;
}

/** Stands the start's read note beside the offer that stands now, or alone where none does. */
export function standReadNote(): void {
  const note = openingReadNote();
  // With nothing offered the newest map's loss is the saved map's: a new map is open.
  readNote = offer ? note : note === 'newest' ? 'saved' : note;
  noteAlone = !offer && readNote !== null;
  if (noteAlone) stopEngagedWatch = watchVisitorEngaged(declineRestoreOffer);
  offerMoved.emit();
}

/** What the standing offer of a stored map was read from: the record's text and what it restored.
 *  The offer's Resume reads the record again under the map's lock and hands this over, so a text
 *  that still stands is not read into a second map (`MapLibrary.read`). Null with no such offer. */
let offeredRead: { id: string; save: string; opened: RestoredAutosave } | null = null;

/** The stored map the standing offer was read from, null for an offer read from the one slot. The
 *  offer holds no lock on it: every tab that would be offered the map shows it, the tab that
 *  resumes first takes it (`resumeStored`), and the offer is withdrawn in the others. */
let offeredMap: string | null = null;
/** Counts the stands, so that a stored map read for an earlier one, or for one since declined, never stands. */
let stands = 0;
/** Whether the standing offer was stood for a map another tab had open, as a start does that finds
 *  it so: such an offer stays while tabs take and let go of the map, its words following
 *  `offeredElsewhere`, where an offer stood for a free map is withdrawn once another tab takes it. */
let offerTakesOver = false;
/** Whether another tab has the offered map open now, as last read: the offer then says so, its
 *  clock stands still, and its Resume takes the map from that tab (`acceptRestoreOffer`). */
let offeredElsewhere = false;

/** Whether the map on offer is open in another tab now, which Resume takes it from. */
export function restoreOfferHeldElsewhere(): boolean {
  return offer !== null && offeredElsewhere;
}

function setOfferedElsewhere(next: boolean): void {
  if (offeredElsewhere === next) return;
  offeredElsewhere = next;
  settleDeadline();
  offerMoved.emit();
}

/** What this page's start stood because the tab's last visit ended on screen without a leave
 *  (`platform/device/tab/visit-mark.ts`): the offer, which then only waits for an answer, or, after two
 *  such ends in a row, the Maps window with no map read. Null on any other start, and once the
 *  offer is answered or the tab has a map (one opened, made or imported, or the fresh map's first
 *  edit): the start has then said what it had to. */
let afterUnleft: 'offer' | 'maps' | null = null;
const afterUnleftMoved = createSignal();
/** Ends the watch for the tab's map while the window stands in a saved map's place. */
let stopMapWatch = (): void => {};

export function setAfterUnleft(next: 'offer' | 'maps' | null): void {
  if (afterUnleft === next) return;
  afterUnleft = next;
  stopMapWatch();
  stopMapWatch = () => {};
  if (next === 'maps') stopMapWatch = watchTabGetsMap(() => setAfterUnleft(null));
  afterUnleftMoved.emit();
}

/** Calls `onMap` once the tab has a map of the visitor's: another map stands in the fresh map's
 *  place, as one opened, made or imported does, or the fresh map takes its first edit. A map on
 *  loan to a Show me is neither. Returns the stop. */
function watchTabGetsMap(onMap: () => void): () => void {
  const offEdit = watchFirstEdit(onMap);
  const offStore = useEditorStore.subscribe((next, previous) => {
    if (next.gridState && next.gridState !== previous.gridState && !next.tourBorrow && !previous.tourBorrow) onMap();
  });
  return () => { offEdit(); offStore(); };
}

/** What the start stood after a visit that ended on screen without a leave, while it still stands. */
export function startAfterUnleftVisit(): 'offer' | 'maps' | null {
  return afterUnleft;
}

export function subscribeStartAfterUnleftVisit(listener: () => void): () => void {
  return afterUnleftMoved.subscribe(listener);
}

/** The picture the browser keeps of the map on offer, for an offer that then builds no picture of
 *  the map; null where the offer builds one, or has none. A start after a visit that ended without
 *  a leave does not build the whole map again for a picture, so it takes whatever is kept. Any
 *  other start takes the kept picture only where it shows the map as the offer would draw it: the
 *  offered save, at the size pictures are kept at now. A kept picture carries no notes, so the
 *  offer draws the map's notes alone over it. */
export function restoreOfferKeptPicture(): string | null {
  if (offeredMap === null || liveMaps().kind !== 'many') return null;
  const entry = liveMaps().entry(offeredMap);
  if (!entry?.thumb) return null;
  return afterUnleft === 'offer' || (offer && keptPicture(entry) === 'shown') ? entry.thumb : null;
}

/** The standing offer, or null. */
export function restoreOffer(): RestoredAutosave | null {
  return offer;
}

export function subscribeRestoreOffer(listener: () => void): () => void {
  return offerMoved.subscribe(listener);
}

/** Declines the standing offer, as Start fresh, the arrival notice's answers, a handed file, another
 *  stored map opened and the visitor setting to work all do, and the edition's own part runs. Where
 *  the browser keeps each map the declined one stays stored as it is, with what is kept with it,
 *  and stays on offer in every other tab that offers it; on the one slot it stays until a map that
 *  holds something is saved. A stored map still being read for an offer is declined with it.
 *  Nothing more when none stands, so a caller never asks whether one does. */
export function declineRestoreOffer(): void {
  stands++;
  offeredMap = null;
  if (noteAlone) {
    noteAlone = false;
    readNote = null;
    stopEngagedWatch();
    stopEngagedWatch = () => {};
    offerMoved.emit();
  }
  if (!offer) return;
  onDeclined?.();
  setOffer(null);
}

/** Judges the offer again by whether another tab holds the offered map now. An offer stood for a
 *  map another tab had open follows it, saying so while one does; any other offer is withdrawn once
 *  one does, as by the tab that resumed it first or opened it any other way: this tab stays on the
 *  map it has and says nothing. */
async function judgeOfferAgain(): Promise<void> {
  const id = offeredMap;
  if (id === null) return;
  const held = (await liveTabMap().heldElsewhere()).has(id);
  if (offeredMap !== id) return;
  if (offerTakesOver) {
    setOfferedElsewhere(held);
    return;
  }
  if (!held) return;
  stands++;
  offeredMap = null;
  if (offer) setOffer(null);
}

const judgeOfferNow = (): void => { void judgeOfferAgain().catch((err) => console.error('[maps] the other tabs\' maps could not be read', err)); };
// Whatever a tab does to a map it tells the others, so an offer is judged again on each word of
// theirs; a tab that closes says nothing, so the page coming back into view judges it too.
subscribeOtherTabs(judgeOfferNow);
if (typeof window !== 'undefined') {
  window.addEventListener('focus', judgeOfferNow);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') judgeOfferNow(); });
}

/** Registers the edition's own part of a decline, page-wide; returns its release. */
export function whenRestoreDeclined(run: () => void): () => void {
  onDeclined = run;
  return () => { if (onDeclined === run) onDeclined = null; };
}

/** Resumes the saved map on offer, as Resume and the offer's own clock do: the offer is taken and
 *  the map opens as a stored map does (`restoreSession`). A resume the repair's question holds back
 *  stands the offer again where the repair ends without it (`offerAgainUnlessOpened`). The one slot
 *  answers before the call returns; a stored map answers once its lock is taken and it is read
 *  again, false where another tab resumed it first, which is no fault and is told to no one. An
 *  offer stood for a map another tab had open is resumed by taking the map from the tab that has it
 *  then, which saves it, lets it go and stands paused, as a take-over from the library does; the
 *  clock (`byItself`) never takes a map from another tab. False when no offer stands. */
export function acceptRestoreOffer(byItself = false): boolean | Promise<boolean> {
  const taken = offer;
  if (!taken) return false;
  const id = offeredMap;
  const takesOver = offerTakesOver && !byItself;
  const known = offeredRead && offeredRead.id === id && offeredRead.opened === taken ? offeredRead : undefined;
  offeredMap = null;
  setOffer(null);
  // One opening at a time, as for every stored map: a second begun meanwhile would let this one's hold go.
  if (id !== null) return oneOpening(() => resumeStored(id, takesOver, known)).then((opened) => opened === true);
  restoreSession(taken, null);
  offerAgainUnlessOpened(taken, null);
  return true;
}

/** Takes stored map `id` for this tab and opens it: the lock decides between two tabs that resume
 *  at once, the tab that has it tells the others, whose offers of the map are withdrawn, and the
 *  record is read again under the lock, so what opens is what is stored now and never what an offer
 *  read earlier; `known`, the offer's own read, spares reading a text that still stands into a
 *  second map. Where `takesOver` and another tab holds the map, the map is taken from that tab
 *  (`TabMap.takeToOpen`). False, with nothing opened, where another tab holds the map and it is not
 *  taken, it cannot be read, or the store refused to take in what the journal holds of it. */
async function resumeStored(id: string, takesOver = false, known?: { save: string; opened: RestoredAutosave }): Promise<boolean> {
  const tab = liveTabMap();
  try {
    const taken = takesOver && (await tab.heldElsewhere()).has(id) ? await takeForResume(tab, id) : await tab.reserve(id);
    if (taken === 'returned') {
      sayUnstored();
      return false;
    }
    if (taken === 'handed') {
      sayHanded();
      return false;
    }
    if (taken === 'unread') {
      sayUnread();
      return false;
    }
    if (taken === 'unready') {
      const apart = await openUnstoredApart(id, false);
      if (apart === 'unstored') sayUnstored();
      return apart !== 'unstored';
    }
    if (taken !== 'reserved') return false;
    tab.tell();
    const read = await liveMaps().read(id, known);
    if (typeof read === 'string' || mapHeld(useEditorStore.getState())) {
      tab.unreserve();
      tab.tell();
      return false;
    }
    restoreSession(read.opened, id);
    offerAgainUnlessOpened(read.opened, id);
    return true;
  } catch (err) {
    console.error('[maps] the saved map could not be resumed', err);
    tab.unreserve();
    return false;
  }
}

/** Takes map `id` from the tab that has it open, for the offer's Resume, answering as `reserve`
 *  does where the map is held for this tab (`reserved`). */
async function takeForResume(tab: ReturnType<typeof liveTabMap>, id: string): Promise<'reserved' | 'unready' | 'unread' | 'returned' | 'handed'> {
  const how = await tab.takeToOpen(id);
  return how === 'taken' ? 'reserved' : how;
}

/** While the repair asked over `taken`'s resume is under way, waits for its end: where the saved map
 *  is not the open one then, as Cancel leaves it in the choice and in the hand repair, the stored
 *  map, which no repair writes, is read again and stands as an offer that waits for an answer. A
 *  map another tab took meanwhile is offered no more. */
function offerAgainUnlessOpened(taken: RestoredAutosave, id: string | null): void {
  if (!useEditorStore.getState().repairSession) return;
  const off = useEditorStore.subscribe((next) => {
    if (next.repairSession) return;
    off();
    if (next.gridState === taken.state || offer) return;
    if (id === null) {
      setOffer(readRestorableAutosave(), true);
      return;
    }
    // Once the cancel has run to its end: it lets go of the map the resume held only after the
    // store has said that the repair is over.
    queueMicrotask(() => {
      if (offer) return;
      void standStoredOffer(id, true).catch((err) => console.error('[maps] the stored map could not be read again', err));
    });
  });
}

/** Reads stored map `id` and stands it as the page's offer, one that only waits for an answer where
 *  `waits`. Nothing stands where this build cannot read the map, where another tab holds it by
 *  then, where this tab itself has it, where the offer was declined while it was read or where
 *  `stillWanted` no longer holds; the map stays stored as it is. `afterStart` says the offer is the
 *  one a start stands after a visit that ended on screen without a leave. */
export async function standStoredOffer(
  id: string, waits = false, stillWanted: () => boolean = () => true, afterStart = false, takesOver = false,
): Promise<void> {
  const stand = ++stands;
  const read = await liveMaps().read(id);
  if (stand !== stands || typeof read === 'string' || !stillWanted()) return;
  const elsewhere = (await liveTabMap().heldElsewhere()).has(id);
  if ((elsewhere && !takesOver) || stand !== stands) return;
  // The map is this tab's already, its own or one another tab took from it, as after a frozen tab
  // took back a map whose resume had stopped at a repair: it is offered to no one here.
  if (liveTabMap().state().id === id) return;
  offeredMap = id;
  offerTakesOver = takesOver;
  offeredElsewhere = elsewhere;
  offeredRead = { id, save: read.save, opened: read.opened };
  setOffer(read.opened, waits);
  // An offer stood again on such a page, as after a cancelled repair, is the same start's offer.
  if (afterStart || (waits && unleftVisits() > 0)) setAfterUnleft('offer');
}

/** Stands what the one slot holds as the page's offer, where it is worth resuming: one that only
 *  waits for an answer after a visit that ended on screen without a leave. */
export function standSlotOffer(): void {
  stands++;
  offeredMap = null;
  const waits = unleftVisits() > 0;
  setOffer(readRestorableAutosave(), waits);
  if (offer && waits) setAfterUnleft('offer');
  standReadNote();
}

/** Tests only: stands `next` as the offer without reading a stored map. */
export function __setRestoreOffer(next: RestoredAutosave | null): void {
  stands++;
  offeredMap = null;
  setAfterUnleft(null);
  setOffer(next);
}

const clock = createRestoreClock({
  runs: () => offer !== null && !offeredElsewhere,
  waitsOnly: () => answerOnly,
  expire: () => { void acceptRestoreOffer(true); },
});

function settleDeadline(afresh = false): void {
  clock.settle(afresh);
}

/** The offer's clock, the same object until it moves. */
export function restoreDeadline(): RestoreDeadline {
  return clock.read();
}

export function subscribeRestoreDeadline(listener: () => void): () => void {
  return clock.subscribe(listener);
}

/** The offer's surface came on screen, held from the start where `heldNow` (`holdRestoreDeadline`):
 *  its clock starts whole, as each showing gives the visitor the full wait. Returns what its leaving
 *  calls, which stops the clock where it stands. */
export function showRestoreDeadline(heldNow = false): () => void {
  return clock.show(heldNow);
}

/** Holds the clock while something on the offer's surface says the visitor is reading it or cannot
 *  see it: the pointer rests on it, focus is on one of its answers, the boot splash covers it or it
 *  is leaving. */
export function holdRestoreDeadline(on: boolean): void {
  clock.hold(on);
}

/** Keyboard focus reached the control that carries the clock: the offer waits for an answer from
 *  then on. */
export function stopRestoreDeadline(): void {
  clock.stop();
}


/** What covers the map as a stored map lands: the edition root's fade. */
let beforeRestore: (() => void) | null = null;

/** Registers what runs just before a stored map replaces the map on screen, page-wide; returns its release. */
export function whenRestoreBegins(run: () => void): () => void {
  beforeRestore = run;
  return () => { if (beforeRestore === run) beforeRestore = null; };
}


const restored = createSignal();

/** Tells whatever is kept with the map that the stored map is back (`onSessionRestored`). */
export function emitSessionRestored(): void {
  restored.emit();
}

/** Calls `listener` after each stored map installed, for whatever is kept with the map (the
 *  assistant's session of it); returns the stop. */
export function onSessionRestored(listener: () => void): () => void {
  return restored.subscribe(() => listener());
}

/** Opens `save` over the live map: the map with its planet adopted into the library, its undo
 *  history and its parked camera, then reports it (`onSessionRestored`) and announces the arrival;
 *  through the landmark repair's gate, so a load that changed what stood under a landmark waits for
 *  the visitor's choice and may never install. As the map installs, what the tab owed the map it had
 *  is saved and the tab is bound to `id`, the record `save` was read from and is held for; with no
 *  `id` (the one slot, or a slot the library could not take in) the tab's saves make a record of
 *  their own where maps are records. A map the visitor chose among the stored ones (`chosen`)
 *  arrives as any map does; the one resumed from the offer says that the last session is back.
 *  `owed` says the record `id` holds nothing of `save` yet, as for a map opened apart
 *  (`openUnstoredApart`), so the save is made once it installs. */
export function restoreSession(save: RestoredAutosave, id: string | null = null, chosen = false, owed = false): void {
  const original: LoadedOriginal = save.source !== undefined
    ? { kind: 'file', file: new Blob([save.source], { type: 'application/json' }), name: saveFileName(save.state, useEditorStore.getState().locale), format: 'json' }
    : { kind: 'map', state: save.state };
  beforeRestore?.();
  openThroughRepair(save.cleared?.report, save.state, () => {
    saveMapBeingLeft();
    installStored(save, id, owed);
    setAfterUnleft(null);
    host.camera.queue(save.camera ?? null);
    restored.emit();
    announceArrival({ kind: chosen ? 'boot' : 'restored' });
  }, original);
}

/** Installs `save` as the live map with its undo history and binds the tab to `id`, the record it
 *  was read from and is held for; with no `id` the tab's saves make a record of their own. Where
 *  the record holds nothing of it yet (`owed`), it is saved now. */
export function installStored(save: RestoredAutosave, id: string | null, owed = false): void {
  loadMap(storedMapPort, save.state);
  const tab = liveTabMap();
  // A map another tab took meanwhile is not this tab's to write: its saves go to a record of their own.
  if (id === null) tab.release();
  else void tab.bind(id).then((how) => { if (how === 'held') tab.release(); });
  adoptInstalledPlanet(save.state);
  if (save.history?.length) useEditorStore.getState().commandExecutor?.restoreHistory(save.history);
  // The map on screen is the record's own: installing it owes the record nothing, so a map opened
  // and left unchanged keeps its text, its time and its picture. One the load had to repair is
  // another map than the record holds, and is saved as it now stands.
  if (owed) {
    const { gridState } = useEditorStore.getState();
    if (gridState) autosave.schedule(gridState, 'edit');
  } else if (!save.cleared?.report) autosave.kept();
}

/** How opening a stored map ended: it is on screen (`opened`, or `open` where it already was the
 *  tab's), the repair asks its question first (`asked`), another tab holds it (`held`), no record
 *  holds the id (`missing`), this build cannot read it (`unreadable`), the map on screen is held
 *  by a planet session or a hand repair (`refused`), the map on screen holds work the browser
 *  refused to store and no file keeps, which opening another map would lose (`unsaved`), another
 *  stored map is being opened in this tab (`busy`), or the browser refused to store the newest save
 *  of the map, which its page left in the journal as it closed, so the map stays unopened and
 *  untaken until the store takes that save, where another tab holds the map (`unstored`), or, where
 *  none does, that save opened as a map of its own and the stored map left as it is (`separate`). */
export type StoredOpen = 'opened' | 'open' | 'asked' | 'held' | 'missing' | 'unreadable' | 'refused' | 'unsaved' | 'busy' | 'unstored' | 'separate' | 'unread' | 'handed';

/** Opens a copy of what the journal holds newest of stored map `id`, whose take-in the store
 *  refused, as a map of its own (`TabMap.apart`), so the player has it on screen to edit and export:
 *  the tab is bound to the new map, whose record is made once the store takes it, and a toast says
 *  so, adding where the store had no room that deleting maps makes some. The stored map keeps its
 *  journal entries and takes them in once the store does. `asked` where the save's repair asks its question first; `unstored`,
 *  with nothing opened, where a tab holds the map or the journal holds no save of it this build
 *  reads. `exporting` where the press was Export first: Save and share opens on the map's file
 *  before the toast, so the toast stands over that window. `still` says whether the opening is
 *  still wanted once the copy is made: where it is not, the copy stays stored and is not opened.
 *  Run inside the tab's one opening. */
export async function openUnstoredApart(id: string, chosen: boolean, exporting = false, still: () => boolean = () => true): Promise<'separate' | 'asked' | 'unstored'> {
  const tab = liveTabMap();
  const apart = await tab.apart(id);
  if (!apart) return 'unstored';
  const read = readStoredSave(apart.save);
  if (!read || !still()) {
    tab.unreserve();
    return 'unstored';
  }
  restoreSession(read, apart.id, chosen, true);
  const asked = useEditorStore.getState().repairSession !== null;
  if (exporting && !asked) useEditorStore.getState().openShare('keep');
  showToast(translate(apart.full ? 'maps.opened_apart_full' : 'maps.opened_apart'), 'info');
  return asked ? 'asked' : 'separate';
}


/** Whether a stored map is being opened in this tab. The map held for the tab, its read and the
 *  binding made as it installs belong to one opening: a second begun meanwhile would let the first
 *  one's hold go and leave the tab bound to one map with another on screen. */
let opening = false;

/** Whether a stored map is being opened in this tab now: a caller that would first ask anything of
 *  storage for another opening refuses at once instead. */
export function storedMapOpening(): boolean {
  return opening;
}

/** Runs `open` as the tab's one opening of a stored map; `busy`, with nothing run, while another is under way. */
export async function oneOpening<T>(open: () => Promise<T>): Promise<T | 'busy'> {
  if (opening) return 'busy';
  opening = true;
  try {
    return await open();
  } finally {
    opening = false;
  }
}

/** Opens stored map `id` in this tab, as the library's Open does. The map is held for the tab while
 *  it is read, and the map the tab had is saved before the new one installs and stays stored.
 *  `starting` says the page is opening its first map, when the map on screen is the start's empty
 *  one whatever the tab is bound to (the one slot is every tab's from the start). `stillWanted`
 *  is asked once the map is read: a start that gave up meanwhile opens nothing over the visitor's map.
 *  `chosen` says the visitor picked this map among the stored ones, as every opening after the
 *  start is and as the start of a tab opened for one map is: such a map arrives as any map does,
 *  and only the map resumed from the offer is announced as the last session. A map opened this way
 *  is the visitor's answer to a saved map still on offer, which is declined first. One stored map
 *  is opened at a time, the start's and the offer's resume included: a second asked for meanwhile
 *  answers `busy`. */
export function openStoredMap(id: string, starting = false, stillWanted: () => boolean = () => true, chosen = !starting): Promise<StoredOpen> {
  return oneOpening(() => openHeldForTab(id, starting, stillWanted, chosen));
}

/** Opens stored map `id` as `openStoredMap` does, first taking it from the tab that has it open,
 *  which saves it, lets it go and stands paused: the map is held for this tab while it is read, so
 *  the tab that had it never finds it free, and this tab is bound to it as it installs, after what
 *  it owed the map on screen is saved. */
export function takeStoredMap(id: string): Promise<StoredOpen> {
  return oneOpening(async () => {
    // Asked before the other tab is: a map this tab cannot open now is not taken from the tab that has it.
    const refused = cannotOpen(id, false);
    if (refused) return refused;
    saveMapBeingLeft();
    await autosave.settled();
    const tab = liveTabMap();
    const how = await tab.takeToOpen(id);
    // The store refused, or did not reach, what the journal holds of the map. A tab that had it was told it has it
    // back, and asking for the lock again would keep it from that tab; where none had it, the
    // newest save opens apart, as the other ways of opening the map open it.
    if (how === 'returned') return 'unstored';
    if (how === 'unread' || how === 'handed') return how;
    if (how === 'unready') return openUnstoredApart(id, true);
    return openHeldForTab(id, false, () => true, true);
  });
}


/** Why this tab opens no stored map `id` now, as the tab and the map on screen stand, before
 *  anything is asked of storage or of the tab that has the map; null where nothing stands against it. */
function cannotOpen(id: string, starting: boolean): StoredOpen | null {
  const now = liveTabMap().state();
  if (!starting && now.id === id && now.status === 'own') return 'open';
  if (mapHeld(useEditorStore.getState())) return 'refused';
  // A map whose newest work is kept nowhere is not left for another on the promise that it stays
  // stored; one another tab took from this tab holds such work only on this screen.
  if (!starting && now.status !== 'none' && mapNotKept()) return 'unsaved';
  return null;
}

async function openHeldForTab(id: string, starting: boolean, stillWanted: () => boolean, chosen: boolean): Promise<StoredOpen> {
  const tab = liveTabMap();
  const refused = cannotOpen(id, starting);
  if (refused) return refused;
  declineRestoreOffer();
  const taken = await tab.reserve(id);
  if (taken === 'unread') return 'unread';
  if (taken === 'unready') return openUnstoredApart(id, chosen);
  if (taken !== 'reserved') return 'held';
  const read = await liveMaps().read(id);
  if (typeof read === 'string') {
    tab.unreserve();
    return read;
  }
  // The caller gave the map up while it was read (a start past its limit): it stays stored, unopened.
  if (!stillWanted() || mapHeld(useEditorStore.getState())) {
    tab.unreserve();
    return 'refused';
  }
  restoreSession(read.opened, id, chosen);
  return useEditorStore.getState().repairSession ? 'asked' : 'opened';
}
