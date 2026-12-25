/*
 * The harness as the frame's first load reads it: the session store the shell and the hosted
 * character watch, the connection store over the credential store and its sealed keys with the
 * readiness reads every surface shares, the model rosters and what each session phase means for the
 * loop. These load with the frame anyway, so they add nothing to the first load; the reading of a
 * pairing link in the page's address adds its own few lines and the wire's constants, and loads the
 * link itself only for a whole code. The panel's own reading is `panel.ts`, loaded with its chunk,
 * and its lazy boundary runs the harness through `panel-runtime.ts`.
 */
import { whenBackOnLeftMap, whenLeavingMap, whenMapLeftComesBack, whenTakingNewMap } from '../editor/live/leave-map';
import { seatMapConversation, type CarriedCheck, type CarriedFit, type MapConversation } from '../editor/live/map-conversation';
import { onSessionRestored } from '../editor/opening/restore';
import { useAgentConnection } from './connection/connection-store';
import type { DesignNotes } from '../core/model/design-notes';
import { designNotesOf } from './core/view/design-notes';
import { useEditorStore } from '../state/store';
import { conversationForFile, jobCount, jobsOfMap, readCarried, typedWords, unplacedJobs } from './session/carried';
import { conversationFitsFile, type CarriedConversation } from '../io/save/sections/conversation';
import { jobRunningIn, panelView, useAgentSession } from './session/session-store';

export { helperViews, jobRunningIn, panelView, useAgentSession } from './session/session-store';
export { PHASE_TRAITS } from './core/phase/session-phase';
export { watchPairAddress } from './exec/pair-address';
export {
  connectionGaps, connectionReady, connectionStamp, effortKey, isConnected, runnerSettings,
  useAgentConnection, type ArmedConnection,
} from './connection/connection-store';

/** Reads the saved provider, model, supervision and key status, as the page opens. */
export function hydrateAssistantConnection(): Promise<void> {
  return useAgentConnection.getState().hydrate();
}

/** The session as the save file's export and import reach it (`editor/live/map-conversation.ts`). A
 *  file's record is read anew at each step, so nothing is held between the confirmation and the import. */
/** The planet the open map stands on, which every order given on it names. */
const openMap = (): string | undefined => useEditorStore.getState().gridState?.template.id;

/** What the text check says of what people typed into `carried`; a check that fails to start
 *  leaves them unchecked, as does one `stopped` before its end. */
async function wordsChecked(carried: unknown, stopped?: AbortSignal): Promise<CarriedCheck> {
  const read = readCarried(carried);
  if ('refused' in read) return 'refused';
  try {
    const { typedWordsChecked } = await import('./exec/content-check');
    return await typedWordsChecked(typedWords(read.log), stopped);
  } catch (err) {
    console.error('[agent] the text check of a carried conversation could not run', err);
    return 'unchecked';
  }
}

/** The open map's conversation as a file carries it, read once for the session as it stands, with
 *  what was asked of it since: the check still running, and what a finished check said. */
interface FileReading {
  key: string;
  record: CarriedConversation | null;
  /** `stop` ends the check: `replaced` by a newer one, whose answer its own then is, or let go of. */
  checking?: { answer: Promise<CarriedFit>; stop: (replaced: boolean) => void };
  fit?: CarriedFit;
}
let reading: FileReading | null = null;
/** The newest record the check passed, and the conversation it is of (`conversationKey`). */
let passed: { of: string; record: CarriedConversation } | null = null;
/** How many times a window let go of what was read for it (`release`): a check begun before the
 *  last one answers nothing more than that it did not finish, and reads and keeps nothing. */
let releases = 0;
const logIds = new WeakMap<object, number>();
let logsSeen = 0;

/** What tells the open map's conversation from another, however far it has grown: its log, where
 *  the open map's orders begin in it, and the planet the open map stands on. */
function conversationKey(): string {
  const { log } = useAgentSession.getState();
  if (!logIds.has(log)) logIds.set(log, ++logsSeen);
  return `${logIds.get(log)}:${log.since ?? 1}:${openMap() ?? ''}`;
}

/** What tells one standing of the session from the next: its conversation and how far its log has grown. */
function standing(): string {
  return `${conversationKey()}:${useAgentSession.getState().log.nextSeq}`;
}

/** The reading for the session as it stands now; one made for an earlier standing ends, and the
 *  check still running for it is replaced. */
function readingNow(): FileReading {
  const key = standing();
  if (reading?.key !== key) {
    reading?.checking?.stop(true);
    reading = { key, record: conversationForFile(useAgentSession.getState().log, openMap()) };
  }
  return reading;
}

/** Whether a file may carry `record`, the open map's conversation. */
async function fitOf(record: CarriedConversation | null, stopped: AbortSignal): Promise<CarriedFit> {
  if (record === null) return jobsOfMap(useAgentSession.getState().log, openMap()) === 0 ? 'fits' : 'unwritable';
  // Past the size a file's conversation may have, its words are not read: the file takes none of it.
  if (!conversationFitsFile(record)) return 'too-long';
  // What a file carries is what an import brings in: read here as an import reads it.
  if ('refused' in readCarried(record)) return 'unwritable';
  const checked = await wordsChecked(record, stopped);
  return checked === 'allowed' ? 'fits' : checked === 'refused' ? 'words' : 'unchecked';
}

const conversation: MapConversation = {
  holds: () => jobsOfMap(useAgentSession.getState().log, openMap()) > 0,
  unplaced: () => unplacedJobs(useAgentSession.getState().log) > 0,
  current: () => readingNow().record,
  fits: () => {
    const now = readingNow();
    if (now.fit !== undefined) return Promise.resolve(now.fit);
    if (now.checking) return now.checking.answer;
    const stopped = new AbortController();
    const of = conversationKey();
    const begun = releases;
    let follows = false;
    const answer = fitOf(now.record, stopped.signal).then((fit): CarriedFit | Promise<CarriedFit> => {
      delete now.checking;
      if (begun !== releases) return 'unchecked';
      // A stopped check read nothing to its end: one a newer check replaced answers what that one
      // answers, so whoever waited for it waits on.
      if (stopped.signal.aborted) return follows ? conversation.fits() : 'unchecked';
      // A check that could not finish is run again when it is asked again.
      if (fit !== 'unchecked') now.fit = fit;
      if (fit === 'fits' && now.record !== null) passed = { of, record: now.record };
      return fit;
    });
    now.checking = { answer, stop: (replaced) => { follows = replaced; stopped.abort(); } };
    return answer;
  },
  passed: () => (passed !== null && passed.of === conversationKey() ? passed.record : null),
  release: () => {
    releases++;
    reading?.checking?.stop(false);
    reading = null;
    passed = null;
  },
  read: (carried) => {
    const read = readCarried(carried);
    return 'refused' in read ? read : { jobs: jobCount(read.log) };
  },
  check: (carried) => wordsChecked(carried),
  bring: (carried) => {
    const read = readCarried(carried);
    return !('refused' in read) && useAgentSession.getState().bringIn(read.log);
  },
};

/** Keeps the assistant's session with its map as the tab changes maps: what the session owes is
 *  stored while the tab is still bound to the map it leaves, and each stored map the editor reports
 *  open reads the session kept with it, whoever opened it, as does the map a cancelled hand repair
 *  takes the tab back to. A new map goes on with the session on screen, which is stored with it
 *  once it is saved. A save file may carry the session and an opened file bring one in, through the
 *  seat the editor declares. Returns the stop. */
export function watchRestoredSession(): () => void {
  const offLeaving = whenLeavingMap(() => useAgentSession.getState().storeOwed());
  const offNew = whenTakingNewMap(() => useAgentSession.getState().goOnWithNewMap());
  const offCameBack = whenMapLeftComesBack(() => useAgentSession.getState().backOnMapLeft());
  const offRestored = onSessionRestored(() => useAgentSession.getState().hydrate());
  const offBack = whenBackOnLeftMap(() => useAgentSession.getState().hydrate());
  const offSeat = seatMapConversation(conversation);
  return () => { offLeaving(); offNew(); offCameBack(); offRestored(); offBack(); offSeat(); };
}

/** The design notes the session `state` makes of the map the tab holds, on the planet `mapId`: its own jobs
 *  given on that very map; undefined where it makes none. */
export function sessionDesignNotes(state: ReturnType<typeof useAgentSession.getState>, mapId: string | undefined): DesignNotes | undefined {
  return designNotesOf(panelView(state), { mapId, since: state.log.since ?? 1 });
}

/** Whether an assistant job is live now. */
export function assistantJobRunning(): boolean {
  return jobRunningIn(useAgentSession.getState());
}
