/** The panel's view of the session log: the types `deriveView` folds the log into. */
import type { CellBox, ToolFacts } from '../tool-facts';
import type {
  ErrorClass, GateOption, GateScope, JobOutcome, OrderPicture, OrderRegion, PlanStage, ToolResultDetail,
} from '../types';
import type { FailedOn, JobStopCause, NestedCallRef, SkillRef } from '../types';
import { PHASE_TRAITS, type JobHold, type OpenGate, type SessionPhase } from '../phase/session-phase';

/** Whether a job's working clock runs in `phase`: in flight and not waiting on the user's answer. */
export function clockRuns(phase: SessionPhase): boolean {
  return PHASE_TRAITS[phase].inFlight && phase !== 'gated';
}

export interface OpRow {
  callId: string; name: string;
  /** Completed arguments support localized descriptions without parsing result prose. */
  input?: Record<string, unknown>;
  /** The cells the arguments name, as their bounding box, where they name a place. */
  footprint?: CellBox;
  /** The cells the call changed on the map, as their box, while that change stands: absent once an
   *  undo or a take-back removed it. A result stored before calls were measured stands for the cells
   *  its landed write's arguments name, or for the job's painted region where they name none. */
  changed?: CellBox;
  /** Most recent undo checkpoint before the operation completed. */
  checkpointIndex?: number;
  /** `skipped` is a user decline, of the call or of the plan it waited on; `cut` is a call left
   *  unresolved when its job ended; `owed` is a call a held job has not started and runs when continued. */
  status: 'run' | 'ok' | 'revert' | 'error' | 'blocked' | 'skipped' | 'cut' | 'owed' | 'words' | 'pending-gate';
  summary: string; detail?: ToolResultDetail; isRead: boolean;
  /** The plan stage the call is filed under: the one active when the log registered it, or the
   *  one being worked for a call still arriving. Absent on a job with no plan. */
  stageIndex?: number;
  /** A successful `load_skill`'s identity, for the op row's skill chip. */
  skill?: SkillRef;
  /** The map as a look drew it: the picture the model was sent, or the one kept for the record where
   *  its seat reads none. Persisted logs omit the data URL. */
  image?: string;
}

/** UI verdict derived from a gate answer. A settled unanswered gate uses `unanswered`. */
export type GateVerdict = 'approved' | 'approved-rest' | 'declined' | 'words' | 'unanswered';

/**
 * Reasoning digest for one turn. The assembler merges a turn's reasoning spans, and stream deltas
 * have no timestamps, so the turn is the finest durable unit for both content and elapsed time.
 */
export interface ThoughtTurn {
  /** The turn's own log seq: the mark's stable key across re-folds. */
  seq: number;
  /** The time the job had worked when the turn was committed, in ms. */
  at: number;
  /** The turn's span, in ms (see above). */
  ms: number;
  chars: number;
  /** Full live text or the persisted excerpt; absent when the provider exposes no text. */
  text?: string;
  /** Operation-list index before the turn's tool calls. */
  beforeIndex: number;
}

/** Persistent record of a supervision question and its eventual answer. */
export interface AskRecord {
  gateId: string;
  scope: GateScope;
  /** The ask's own sentence, logged in the locale it was asked in (never re-translated). */
  summary: string;
  callId?: string;
  /** The call asked about, where the step `callId` names makes it inside itself. */
  call?: NestedCallRef;
  /** Absent while the ask is still open. */
  verdict?: GateVerdict;
  /** The sentence a `words` answer carried: typed, or the offer that was taken. */
  words?: string;
  /** How a `words` answer was given: an earlier version's picture answer taken (`picked`), a quick answer, or typed. */
  answeredBy?: 'option' | 'quick' | 'typed';
  /** The index of the option taken, where `answeredBy` is `option`. */
  picked?: number;
  /** Proposed stages carried by a gated `update_plan` call before approval. */
  stages?: PlanStage[];
  /** Quick answers offered with the question. */
  quickAnswers?: string[];
  /** Picture answers a question of an earlier version offered. */
  options?: GateOption[];
  /** The question may be answered by approving the rest of its job. */
  offersRest?: true;
}

/** A picture the user gave with an order, as the page still holds it. */
export interface GivenPicture { from: OrderPicture['from']; src: string }

export interface JobView {
  orderSeq: number; orderText: string;
  /** The pictures the user gave with the order, while the page holds them: none after a reload, and
   *  none on an order the app's own check refused. */
  pictures?: readonly GivenPicture[];
  /** The job stopped sending its order's pictures: a provider refused a request for its `size`, or the
   *  device's `check` did not pass one a continued job would have sent, which then leaves the record. */
  picturesUnsent?: 'size' | 'check';
  /** How many pictures the order was given, which a stored record keeps as well. */
  picturesGiven?: number;
  /** Timestamp used by the history record. */
  orderAt: number;
  /** Template ID stamped on the order. Missing IDs cannot pass the rollback map guard. */
  mapId?: string;
  /** Region attached to the order; the live composer region may later differ. */
  region?: OrderRegion;
  /** On a job a caller outside the app worked: the name that caller gave itself. No user typed its order. */
  outside?: string;
  /** The job came with a map file: it ran in another browser, and no entry of the open map's history is its own. */
  carried?: true;
  plan?: { stages: PlanStage[]; currentIndex: number; doneCount: number; revision: number };
  /** Every ask this job made, in the order it made them, each carrying its verdict once answered. */
  asks: AskRecord[];
  ops: OpRow[]; steerNotes: string[];
  /** The latest sentence the model said in this job, from a committed turn or the one arriving. */
  says?: string;
  /** The line shown for each of the user's notes or typed answers the content check refused. */
  refusals?: string[];
  /** The displayed response text is still streaming. */
  saysStreaming?: true;
  outcome?: JobOutcome; summary?: string;
  /** Error class of the incident the job stopped on. */
  errorCls?: ErrorClass;
  /** What the provider answered, where the incident's class has no sentence of its own (`core/errors.ts:providerSaid`). */
  errorSaid?: string;
  /** The connection that incident failed on, where its record kept it. */
  failedOn?: FailedOn;
  /** The job's undo watermarks, oldest first. `rewound` marks one a recorded rewind took back, with
   *  every step from it on; the first so marked is the whole job rewound (`job-readings.ts:isRewound`). */
  checkpoints: { undoIndex: number; label: string; stageIndex?: number; rewound?: true }[];
  /** The undo depth up to which the entries above the first checkpoint are the job's own: its depth
   *  at settlement, lowered by a recorded rewind that reached below it and by a later job of the same
   *  map that began below it. */
  endUndoIndex?: number;
  /** Why an ended job stopped, where the user did not stop it (`core/types.ts:JobStopCause`). */
  stoppedBy?: JobStopCause;
  /** First occurrence of each side stamp, positioned among operation and thought rows; `interrupted`
   *  marks where a held job was continued. */
  stamps: { kind: 'compaction' | 'damper' | 'interrupted'; beforeIndex: number }[];
  /** Done-job classification: issued write, text-only answer, or no output. */
  kind?: 'build' | 'answer' | 'quiet';
  /** The model chose to end its closing text with a question. */
  question?: boolean;
  /** True for a completed, non-question job with at least one applied write. */
  celebrate: boolean;
  /**
   * Reasoning observed in committed and live turns. Character counts work across providers whose
   * token accounting differs; a turn may count without text when the provider hides its reasoning.
   */
  thought?: {
    chars: number;
    turns: number;
    /** Committed turns that thought, oldest first. */
    marks: readonly ThoughtTurn[];
    /** The committed turns' total span, in ms. */
    ms: number;
    /** What the turn still streaming has thought so far, where it is exposing the text. */
    live?: string;
  };
  /** Loaded skills in newest-use order, deduplicated by name. */
  skills: SkillRef[];
  /** The time the job has worked, by the log's own times: `ms` up to its last event, leaving out
   *  the stretches it was held or waited on the user's answer, and `since`, that event's time,
   *  while its clock still runs (`job-readings.ts:timeWorked`). */
  worked: { ms: number; since?: number };
}

export interface PanelView {
  phase: SessionPhase;
  /** The jobs that reached an end, oldest first. The last is the held job where `held` says the job
   *  spent its allowance or stopped on an error. */
  jobs: JobView[];
  /** The job in flight, or the one stopped partway. */
  current?: JobView;
  /** The held job, `current` after a stop and the last of `jobs` otherwise: why it is held and, for a stop, what stopped it
   *  where the user did not. Absent while a job runs or none can be continued. */
  held?: JobHold;
  /** The questions the running job waits on, oldest first, each of them answerable; absent when it
   *  waits on none or no loop is there to take an answer. */
  gates?: readonly OpenGate[];
  queuedSteers: { seq: number; text: string }[];
  retry?: { attempt: number; cls: ErrorClass; delayMs: number; since: number };
  /** The current job's turn in progress and its allowance, both from `core/loop/job/governor.ts:turnCount`. */
  turn?: { n: number; of: number };
  /** Suggested composer text for the latest order, cleared when a new order starts. */
  suggestion: string | null;
  /** Timestamp of the last event in log order, or zero for an empty log. */
  lastEventAt: number;
}

/** The tool facts a projection reads: which ops are reads, and where a call's arguments point. */
export type ProjectionFacts = Pick<ToolFacts, 'access' | 'footprint'>;

/** The view of an empty log, with `over` laid on top: a picture of the panel starts from it. */
export function emptyView(over: Partial<PanelView> = {}): PanelView {
  return {
    phase: 'idle', jobs: [], queuedSteers: [], suggestion: null, lastEventAt: 0,
    ...over,
  };
}

/** A job with its order and nothing recorded yet, with `over` laid on top. */
export function emptyJob(over: Partial<JobView> = {}): JobView {
  return {
    orderSeq: 1, orderText: '', orderAt: 0, asks: [], ops: [], steerNotes: [], checkpoints: [], stamps: [], celebrate: false, skills: [],
    worked: { ms: 0 },
    ...over,
  };
}
