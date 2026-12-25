/** Provider-neutral stream and event-log types, with the small pure readings every projection shares. */
import { oneLine } from '../../core/base/text';
import type { RegionBounds } from '../../core/grid/rect';
import type { CellBox } from './tool-facts';

/** `config` identifies an invalid connection; `model` identifies a model unavailable there;
 *  `local-network` is a local-network http endpoint that nothing answered, which the browser may have blocked. */
export type ErrorClass =
  | 'auth' | 'quota' | 'rate-limit' | 'overloaded' | 'network' | 'cors' | 'local-network'
  | 'overflow' | 'abort' | 'config' | 'model' | 'account' | 'unknown';

/** A failed turn. Producers must redact `detail` before constructing it. */
export interface TurnError { cls: ErrorClass; detail: string; retryAfterMs?: number; status?: number }

/** `refused`: the provider declined to answer, by its content filter or the model's own refusal. */
export type StopReason = 'stop' | 'tool-calls' | 'length' | 'error' | 'aborted' | 'refused';

/** Why a job stopped where the user did not stop it: another map took its map's place, another tab
 *  took its map over, the page was reloaded under it, the key it ran on was removed, or the provider
 *  declined to answer a turn. The runner aborts its signal with one of the first four and `stopJob`
 *  records it; the loop ends a job on the last itself. A record with none was stopped by the user. */
export type JobStopCause = 'map-left' | 'map-taken' | 'reload' | 'key-removed' | 'refused';
export const MAP_LEFT: JobStopCause = 'map-left';
/** Another tab took the map over: this tab saves nothing it changes until it takes the map back. */
export const MAP_TAKEN: JobStopCause = 'map-taken';

/** Why a job is held, to be continued as the same job: it was stopped, it spent its turn allowance,
 *  or it ended on an error a continuation can retry. */
export type HoldReason = 'stopped' | 'allowance' | 'error';

/** The connection a turn failed on. `keyStamp` is when the connection store last filed a key for the
 *  provider, never the key or anything derived from it. */
export interface FailedOn {
  provider: string; model: string;
  /** The custom endpoint's address as origin and path, never its query, fragment or user info; absent for a provider's own hosts. */
  endpoint?: string;
  region?: number;
  keyStamp: number;
  /** When the custom endpoint last answered a check the page could read; absent for a provider's
   *  own hosts and for an endpoint that never answered one. */
  answered?: number;
}

/** Provider-interrupted turns excluded from replay, evaluation and reply suggestions. */
export const DROPPED_STOPS: ReadonlySet<StopReason> = new Set<StopReason>(['aborted', 'error', 'length', 'refused']);

/** Provider-reported token accounting stored with an assistant turn. */
export interface Usage {
  input: number; output: number; cacheRead?: number; cacheWrite?: number;
  /** Every token the request carried, cached ones included, whatever `input` counts on the provider. */
  context?: number;
}

export interface TextPart { kind: 'text'; text: string; done: boolean }
export interface ReasoningPart {
  kind: 'reasoning';
  text: string;
  done: boolean;
  /** Original character count when `text` is a persisted excerpt. */
  chars?: number;
}
/** Maximum reasoning excerpt persisted with an event. */
export const REASONING_EXCERPT_CHARS = 240;
/** Measures non-empty reasoning from its original count when available, otherwise from its text. */
export function thoughtSize(p: ReasoningPart): number {
  return p.text.trim().length === 0 ? 0 : p.chars ?? p.text.length;
}
/** A streamed tool call. Execution outcomes live in `toolResult` events. */
export interface ToolPart {
  kind: 'tool';
  callId: string;
  name: string;
  /** Best-effort object while args stream; the authoritative parse lands with the final event. */
  input: Record<string, unknown>;
  /** The raw arg buffer; kept until `argsDone`, then only when the parse failed. */
  rawInput?: string;
  argsDone: boolean;
}
export type Part = TextPart | ReasoningPart | ToolPart;

/** Adapter normalization applied to a provider turn without changing its projected parts. */
export type TurnQuirk = 'tool-call-as-prose';

/** What an adapter emits. Adapters normalize both SDK dialects to this. */
export type StreamEvent =
  | { t: 'text'; delta: string }
  | { t: 'reasoning'; delta: string }
  | { t: 'tool-start'; callId: string; name: string }
  | { t: 'tool-args'; callId: string; delta: string }
  | { t: 'done'; stop: StopReason; usage?: Usage; raw?: unknown; final?: FinalToolCall[]; quirks?: TurnQuirk[] }
  | { t: 'error'; error: TurnError };

/** Provider-finalized call; `args` is absent when its streamed JSON could not be parsed. */
export interface FinalToolCall { callId: string; name: string; args?: Record<string, unknown>; rawArgs: string }

export interface PlanStage { label: string }

/** Validates model-authored plan stages for both the loop and the pre-approval projection; a label reads on one line wherever it is repeated. */
export function parseStages(raw: unknown): PlanStage[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const stages: PlanStage[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const label = (item as Record<string, unknown>).label;
    if (label === undefined) continue;
    stages.push({ label: oneLine(String(label)) });
  }
  return stages.length > 0 ? stages : undefined;
}

/**
 * Where a `stage` event's index leaves a plan of `stageCount` stages: `done` counts completed stages
 * (the stage count once all are complete) and `current` is the stage in hand.
 */
export function stageProgress(index: number, stageCount: number): { done: number; current: number } {
  const done = Math.min(Math.max(index, 0), stageCount);
  return { done, current: Math.min(done, Math.max(stageCount - 1, 0)) };
}

/** Kana, CJK ideographs, Hangul and full-width forms, which tokenizers take at about one a token. */
const WIDE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g;

/** Default token estimate for text: a wide character a token, about four other characters a token. */
export const estimateTokens = (s: string): number => {
  const wide = s.match(WIDE)?.length ?? 0;
  return Math.ceil(wide + (s.length - wide) / 4);
};

/** Supervision levels, strictest first. */
export const OVERSIGHTS = ['strict', 'checkpoint', 'yolo'] as const;
export type Oversight = typeof OVERSIGHTS[number];

export function isOversight(value: unknown): value is Oversight {
  return (OVERSIGHTS as readonly unknown[]).includes(value);
}

/** `allow-rest` approves its question and every later one of its job; `allow-always` is that answer
 *  as logs stored it before it had a job to end with, and is no longer written. */
export type GateAnswer = 'allow' | 'allow-rest' | 'allow-always' | 'skip' | 'words';

/** Whether an answer approves every later question of its job. */
export const approvesRest = (answer: GateAnswer): boolean => answer === 'allow-rest' || answer === 'allow-always';

/** Whether an answer lets its call run. */
export const allows = (answer: GateAnswer): boolean => answer === 'allow' || approvesRest(answer);

export type JobOutcome = 'done' | 'capped' | 'aborted' | 'incident';

/** How a skill shapes the work: a method to follow or a style to apply. */
export type SkillKind = 'method' | 'style';
/** The identity a loaded skill leaves on the record. */
export interface SkillRef { name: string; kind: SkillKind; title: string }
/** How a delegated helper's child operation ended. */
export type ChildOpStatus = 'ok' | 'error' | 'revert';

/** What a tool may do to the map: `read` leaves it, `write` edits what its arguments name, `wide`
 *  edits beyond them (a region clear, a routed network, the shared history, a helper's burst). */
export type ToolAccess = 'read' | 'write' | 'wide';

/**
 * One tool a step of several calls ran. A read is listed where a call of it answered, with how many
 * did; an edit wherever the step called it, with how many of its calls left edits on the map (`calls`,
 * zero where none did) and what those changed.
 */
export interface StepWork {
  name: string;
  write?: true;
  calls: number;
  cells: number;
  objects: number;
  /** The catalog ids the landed calls named, the first few. */
  items?: string[];
}

/** A call a step makes inside itself, as the question about it keeps it. */
export interface NestedCallRef { name: string; input: Record<string, unknown> }

/** What the job's gate answers about a call a step is about to make inside itself: it runs, `approved`
 *  where the user allowed it at its own question, or it does not, with the sentence its caller reads.
 *  A declined call and one the job was stopped at end the step; one withheld for a plan is refused alone. */
export type NestedAdmission =
  | { go: true; approved?: true }
  | { go: false; why: 'declined' | 'withheld' | 'stopped'; note: string };

/** The job's gate as a step that makes calls inside itself is handed it. */
export type AdmitNested = (call: NestedCallRef) => Promise<NestedAdmission>;

/** Structured tool-result details used by the local view, never sent to the provider. */
export interface ToolResultDetail {
  cells?: number; objects?: number; reverted?: boolean; regionBlocked?: boolean;
  /** Post-stroke rollback left commands applied; counts describe the retained changes. */
  partialRevert?: true;
  /** The content opens with a summary banner; the reason a reader can act on starts on its next line. */
  banner?: true;
  /** A script looked at the map (a reading, a check or a picture) after its last landed write. */
  verified?: true;
  /** A script drew planning annotations. */
  sketched?: true;
  /** What a step of several calls did, by the tool each call ran, in the order each tool was first called. */
  work?: StepWork[];
  /** Identity of a successfully loaded skill. */
  skill?: SkillRef;
  /** Marks a result carrying a loop-authored retry, revert or repeat-refusal nudge. */
  damper?: true;
  /** Marks an identical failed call refused by the loop without another execution. */
  repeatRefused?: true;
  /** The content is a loop-authored note standing where the tool's own answer would be. */
  loopNote?: true;
  /** The loop held the call back for a reason outside it, so the result says nothing of how the call would fare. */
  withheld?: true;
  /** The call was turned away only until other work ends (a brief beside the helpers at work), so the same call sent again repeats no failure. */
  deferred?: true;
  /** A call the step made inside itself was not let through and the step ended there: the user
   *  declined it, or the job was stopped while it asked. What had landed before it stays. */
  halted?: 'declined' | 'stopped';
  /** Ordered child operations retained after a delegated helper's child log closes. */
  childOps?: { name: string; status: ChildOpStatus; skill?: SkillRef }[];
  /** Incident class that ended a failed child job. */
  childError?: ErrorClass;
  /** The helper the call briefed, kept so its steps and reasoning stay readable with the job's own. */
  helper?: HelperRecord;
  /** Rule identities and parameters used to localize refusal details for the panel. */
  violations?: { ruleId: string; message: string; params?: Record<string, string | number> }[];
  /** The map's undo history as the call left it, on every call measured at the map: unchanged below
   *  depth `from`, `to` entries deep. A result stored before calls were measured has none. */
  history?: { from: number; to: number };
  /** The cells the call's own history entries changed, as their box; absent where it left none. */
  changed?: CellBox;
}

/** Who a helper is: its short name, its goal as `task`, its area on the map and its turn allowance. */
export interface HelperIdentity { label: string; task: string; area: CellBox; turns: number }

/** A finished helper's record: who it was and its own log as a trail (`core/view/helper-view.ts:helperTrail`),
 *  which the lead's projection folds as it folds the lead's log. */
export interface HelperRecord extends HelperIdentity { events: readonly SessionEvent[] }

/** The region an order was given, as its job keeps it for every launch: its size and bounds, and its
 *  cells as `spans` (`core/order-region.ts`), row runs written flat as y, first x, last x. An order
 *  stored with bounds alone says that a region stood and not where its cells were. */
export interface OrderRegion extends RegionBounds { spans?: readonly number[] }

/** A picture the user gave with an order: one they chose (`file`) or the view on screen (`view`), as a data
 *  URL redrawn at most `ORDER_PICTURE_PX` on its long side. `image` is absent in a log read from storage,
 *  which keeps that a picture stood and never its pixels. */
export interface OrderPicture { from: 'file' | 'view'; image?: string }

/** The long side an order's picture is redrawn to, in px: the size of the assistant's own looks. */
export const ORDER_PICTURE_PX = 1024;

/** The most pictures one order takes: one batch of the replay's picture shedding (`request/project-messages.ts`),
 *  since an order's pictures ride every request of its job and that rule never sheds them. */
export const ORDER_PICTURES_MAX = 4;

/** What a question is about: a call to approve, a plan to approve, or a choice the model put to the
 *  user (`ask`), whose `summary` is the question and whose `quickAnswers` are the answers offered. */
export type GateScope = 'tool' | 'plan' | 'ask';

/** A picture answer an earlier version's question offered: its caption and the map rectangle it showed. */
export interface GateOption { cap: string; rect?: { x1: number; y1: number; x2: number; y2: number } }

interface Base { seq: number; at: number }
export type SessionEvent = Base & (
  // `mapId` binds rollback to the template active when the order was submitted.
  /** `forkedAt` is on a forked helper's order: the seq, in its lead's log, of the turn it started from. The lead's
   *  conversation up to there is what its requests open with, and is never copied into the helper's own log. */
  /** `outside` is on the order of a job a caller outside the app works: the name that caller gave itself, on one line.
   *  No user typed such an order; its `text` is the harness's own sentence for a later model that replays it. */
  /** `pictures` are what the user gave with the order, kept with the page alone. `carried` is on an order a map file
   *  brought in (`session/carried.ts`): its job ran in another browser, so it names no map and nothing of the open
   *  map's history is its own. */
  | { kind: 'order'; text: string; mapContext: string; region?: OrderRegion; mapId?: string; forkedAt?: number; outside?: string;
      pictures?: readonly OrderPicture[]; carried?: true }
  // `rawModel` binds provider-specific raw blocks to the model allowed to receive them again.
  // `local` marks the reply the app wrote to an order its text check refused: no request carries
  // that order or this reply (`core/loop/job/job-reads.ts:unsentSeqs`).
  | { kind: 'assistant'; parts: Part[]; stop: StopReason; usage?: Usage; raw?: unknown; rawModel?: string;
      error?: TurnError; quirks?: TurnQuirk[]; local?: true }
  // `write` and `turnSeq` preserve executor classification and call occurrence identity. `image` is the
  // picture the model was sent; `scene` is a look's picture kept for the record alone, never sent.
  | { kind: 'toolResult'; callId: string; name: string; content: string; isError: boolean; image?: string; scene?: string;
      detail?: ToolResultDetail; write?: boolean; turnSeq?: number }
  | { kind: 'steer'; text: string }
  // `returned` marks a note handed back to the user unread, as text for the composer.
  | { kind: 'steerRecalled'; steerSeq: number; returned?: true }
  | { kind: 'steerDelivered'; steerSeq: number }
  // Offered quick answers distinguish an answer taken from a typed one; `options` is written by
  // earlier versions only and read for the record.
  // `offersRest` marks a question that may be answered by approving the rest of its job.
  // `call` is the call the question is about where the step named by `callId` makes it inside itself.
  | { kind: 'gateAsked'; gateId: string; scope: GateScope; callId?: string; summary: string; turnSeq?: number;
      quickAnswers?: string[]; options?: GateOption[]; offersRest?: true; call?: NestedCallRef }
  | { kind: 'gateAnswered'; gateId: string; answer: GateAnswer; words?: string }
  // The content check refused the user's queued note (`steerSeq`) or typed gate answer (`gateId`):
  // the note is never delivered, the answer counts as a skip, and `reply` is the line shown instead.
  | { kind: 'noteRefused'; steerSeq?: number; gateId?: string; reply: string }
  | { kind: 'plan'; stages: PlanStage[]; revision: number }
  | { kind: 'stage'; index: number }
  | { kind: 'checkpoint'; undoIndex: number; label: 'job' | 'stage' | 'write'; stageIndex?: number }
  // Written by earlier versions only, and read as `paused`.
  | { kind: 'pauseRequested' }
  // The job is held where it stopped; `by` is absent where the user stopped it.
  | { kind: 'paused'; by?: JobStopCause }
  // The held job is taken on again, from a stop, a spent turn allowance or an error alike.
  // `memoryLost` marks one taken on by a page that no longer held what its scripts kept or its materials.
  | { kind: 'resumed'; note?: string; memoryLost?: true }
  // Persistent loop-authored instruction replayed as a user message on the next turn.
  // Its tag also enforces at-most-once delivery, review and unfinished-plan nudges per job.
  // `picture-shed` and `picture-blocked` mark where the order's pictures stop being sent: after a request
  // refused for its size, or after the device's check did not pass one a continued job would have sent.
  | { kind: 'systemNote'; text: string; note: 'delivery' | 'review' | 'plan-close' | 'plan-sketch' | 'picture-shed' | 'picture-blocked' }
  | { kind: 'retry'; attempt: number; cls: ErrorClass; delayMs: number }
  | { kind: 'compaction'; summary: string; retainedFromSeq: number }
  // `on` is absent in records written before incidents kept it.
  | { kind: 'incident'; error: TurnError; on?: FailedOn }
  // Optional composer text belongs to one settled order and is never a sent message.
  | { kind: 'replySuggested'; orderSeq: number; reply: string; usage?: Usage }
  // `summary` preserves the final turn's words. `question` marks a model-chosen question ending;
  // truncated and aborted fragments retain their text without entering the waiting state.
  // `undoIndex` pairs with the first checkpoint to bound the job's own undo entries.
  | { kind: 'jobEnd'; outcome: JobOutcome; summary?: string; question?: boolean; undoIndex?: number; stoppedBy?: JobStopCause }
  // The user rewound the map to `undoIndex`, taking back every edit the job of `orderSeq` had above it.
  | { kind: 'rewound'; orderSeq: number; undoIndex: number }
  // The planning annotations layer moved in a job's flow: hidden by the app as the job began to build,
  // shown again for the job's own annotation edit, or found or left as the user set it, which then
  // stands for the rest of that job.
  | { kind: 'annotationsLayer'; shown: boolean; by: 'job' | 'user' }
);
export type SessionEventInput =
  SessionEvent extends infer E ? (E extends Base & infer R ? R : never) : never;
