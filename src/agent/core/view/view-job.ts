/** One job's span of the log, accumulated while `deriveView` folds it and settled into a `JobView`. */
import { onlyRead, resultStatus, retainedWrite } from '../tool-result';
import { thoughtSize } from '../types';
import type { ErrorClass, FailedOn, GateAnswer, JobOutcome, JobStopCause, OrderPicture, OrderRegion, Part, PlanStage, SessionEvent, TextPart } from '../types';
import type {
  AskRecord, GateVerdict, GivenPicture, JobView, OpRow, ProjectionFacts, ThoughtTurn,
} from './view-types';
/** Exhaustive mapping from persisted gate answers to UI verdicts. */
export const GATE_VERDICT: Record<GateAnswer, GateVerdict> = {
  allow: 'approved',
  'allow-rest': 'approved-rest',
  'allow-always': 'approved-rest',
  skip: 'declined',
  words: 'words',
};

type ToolResultEvent = Extract<SessionEvent, { kind: 'toolResult' }>;

/** Mutable accumulator for one order-to-settlement span during the log fold. */
export interface JobBuilder {
  orderSeq: number; orderText: string; orderAt: number; region?: OrderRegion; mapId?: string; outside?: string; carried?: true;
  /** The pictures the order still holds; none once the app's own reply refused the order. */
  pictures?: readonly GivenPicture[];
  /** How many pictures the order was given, which a stored record keeps as well. */
  picturesGiven?: number;
  /** Why the job no longer sends its order's pictures, once the loop noted so. */
  picturesUnsent?: 'size' | 'check';
  plan?: JobView['plan'];
  callOrder: string[];
  names: Map<string, string>;
  inputs: Map<string, Record<string, unknown>>;
  checkpointByCall: Map<string, number>;
  results: Map<string, ToolResultEvent>;
  gateIdToCallId: Map<string, string>;
  /** The asks, in ask order, mutated in place as their answers land. */
  asks: AskRecord[];
  /** Proposed stages indexed before a gated plan becomes an accepted `plan` event. */
  planStagesByCall: Map<string, PlanStage[]>;
  /** Active plan stage captured when each call is registered. */
  stageByCall: Map<string, number>;
  /** Furthest stage reached by either a stage event or its checkpoint. */
  stageAt: number;
  pendingGateCallIds: Set<string>;
  skippedCallIds: Set<string>;
  wordsCallIds: Set<string>;
  /** The calls whose measured change stands on the map, oldest first, each with the undo depth its
   *  entries start at; the depths only rise. */
  standing: { callId: string; from: number }[];
  /** The calls whose change an undo or a take-back removed. */
  undone: Set<string>;
  /** True once a write call is issued, including one stopped at its supervision gate. */
  writeIssued: boolean;
  /** True once a write result succeeds without being reverted. */
  writeApplied: boolean;
  steerNoteSeqs: number[];
  refusals: string[];
  checkpoints: JobView['checkpoints'];
  /** The watermark a recorded rewind left a held job at; cleared once the job moves again. */
  rewoundTo?: number;
  stamps: JobView['stamps'];
  /** Reasoning characters in committed turns; `settle` adds the live stream. */
  thoughtChars: number;
  thoughtTurns: number;
  /** One digest per committed turn that thought, in log order. */
  thoughtMarks: ThoughtTurn[];
  /** The latest sentence a committed turn said. */
  says?: string;
  skills: JobView['skills'];
  /** The incident the job stopped on, until a continuation takes the job past it. */
  incident?: { cls: ErrorClass; said?: string; on?: FailedOn };
  /** Time worked up to the job's last event, in ms. */
  workedMs: number;
}

export function newJob(
  order: { seq: number; text: string; at: number; region?: OrderRegion; mapId?: string; outside?: string; pictures?: readonly OrderPicture[]; carried?: true },
): JobBuilder {
  const pictures = (order.pictures ?? []).flatMap((picture) => (picture.image !== undefined ? [{ from: picture.from, src: picture.image }] : []));
  return {
    orderSeq: order.seq, orderText: order.text, orderAt: order.at, region: order.region, mapId: order.mapId, outside: order.outside,
    ...(order.carried ? { carried: true as const } : {}),
    ...(pictures.length > 0 ? { pictures } : {}),
    ...(order.pictures !== undefined && order.pictures.length > 0 ? { picturesGiven: order.pictures.length } : {}),
    callOrder: [], names: new Map(), inputs: new Map(), checkpointByCall: new Map(), results: new Map(),
    gateIdToCallId: new Map(), asks: [], planStagesByCall: new Map(),
    stageByCall: new Map(), stageAt: 0,
    standing: [], undone: new Set(),
    pendingGateCallIds: new Set(), skippedCallIds: new Set(),
    wordsCallIds: new Set(), writeIssued: false, writeApplied: false,
    steerNoteSeqs: [], refusals: [], checkpoints: [], stamps: [],
    thoughtChars: 0, thoughtTurns: 0, thoughtMarks: [], skills: [], workedMs: 0,
  };
}

/** Files what a result says of the map's history: every change that stood where the call's own
 *  entries now start is gone, whatever removed it, and the call's own change stands. */
export function fileChange(job: JobBuilder, e: ToolResultEvent): void {
  const history = e.detail?.history;
  if (!history) return;
  dropStanding(job, history.from);
  if (e.detail?.changed) job.standing.push({ callId: e.callId, from: history.from });
}

function dropStanding(job: JobBuilder, depth: number): void {
  while (job.standing.length > 0 && job.standing[job.standing.length - 1]!.from >= depth) job.undone.add(job.standing.pop()!.callId);
}

/** Marks every change of `job` whose entries start at or above undo depth `depth` as removed, as a
 *  rewind to that depth leaves them. A result stored before calls were measured goes by its
 *  checkpoint's depth. */
export function undoChanges(job: JobBuilder, depth: number): void {
  dropStanding(job, depth);
  for (const [callId, checkpoint] of job.checkpointByCall) {
    if (job.results.get(callId)?.detail?.history === undefined && job.checkpoints[checkpoint]!.undoIndex >= depth) job.undone.add(callId);
  }
}

/** `job`'s rows without the changes whose entries start at or above undo depth `depth`. */
function rowsBelow(job: JobView, depth: number): OpRow[] {
  return job.ops.map((op) => {
    if (!op.changed) return op;
    const from = op.detail?.history?.from ?? (op.checkpointIndex !== undefined ? job.checkpoints[op.checkpointIndex]?.undoIndex : undefined);
    if (from === undefined || from < depth) return op;
    const { changed: _removed, ...row } = op;
    return row;
  });
}

/** A settled job none of whose entries stand at or above undo depth `depth` any more. */
export function endedBelow(job: JobView, depth: number): JobView {
  return { ...job, ops: rowsBelow(job, depth), endUndoIndex: Math.min(job.endUndoIndex ?? depth, depth) };
}

/** `checkpoints` with every one at or above `undoIndex` marked as taken back. */
export function takenBack(checkpoints: JobView['checkpoints'], undoIndex: number): JobView['checkpoints'] {
  return checkpoints.map((c) => (c.undoIndex >= undoIndex && c.rewound !== true ? { ...c, rewound: true as const } : c));
}

/** A settled job after the map was rewound to `undoIndex`: its checkpoints from there on are taken
 *  back, and nothing above the watermark is its own any more. */
export function rewoundJob(job: JobView, undoIndex: number): JobView {
  return { ...endedBelow(job, undoIndex), checkpoints: takenBack(job.checkpoints, undoIndex) };
}

/** Records the first stamp of each kind at its operation-list position. */
export function stamp(job: JobBuilder, kind: JobView['stamps'][number]['kind']): void {
  if (job.stamps.some((s) => s.kind === kind)) return;
  job.stamps.push({ kind, beforeIndex: job.callOrder.length });
}

/** The most a row shows of one result line, in characters. */
const RESULT_LINE_CHARS = 96;

/** The lines of a result a row may show: its first two with text, the banner a `detail.banner`
 *  result opens with and the line after it, each cut to a row's width. */
export function resultHead(content: string): string[] {
  return content.split('\n').map((l) => l.trim()).filter((l) => l !== '').slice(0, 2).map((l) => l.slice(0, RESULT_LINE_CHARS));
}

/** Returns the first substantive result line, skipping the banner a `detail.banner` result opens with. */
function resultLine(result: ToolResultEvent): string {
  const lines = resultHead(result.content);
  return (result.detail?.banner ? lines[1] : lines[0]) ?? '';
}

/** Derives a call status, converting unresolved calls to `cut` when their job has settled. */
function opStatus(
  pendingGate: boolean, skipped: boolean, words: boolean, result: ToolResultEvent | undefined,
  settled: boolean,
): OpRow['status'] {
  if (pendingGate) return settled ? 'cut' : 'pending-gate';
  if (words) return 'words';
  // A call held back for a plan the user declined never ran, so it reads as declined, not as failed.
  if (skipped || result?.detail?.withheld) return 'skipped';
  // A step that ended at a call inside it with nothing landed never made an edit: declined, or cut by the stop.
  if (result?.detail?.halted && !retainedWrite(result)) return result.detail.halted === 'declined' ? 'skipped' : 'cut';
  if (result) return resultStatus(result);
  return settled ? 'cut' : 'run';
}

/** Joins tool parts (committed via `assistant` events, or still streaming in `live`), their
 *  results and their gate/skip history by callId, in first-appearance order. `live` extends the
 *  registry with any call the assembler has not yet committed as an `assistant` event, but never
 *  duplicates one already known from the committed history. */
function buildOps(
  job: JobBuilder, live: readonly Part[] | undefined, facts: ProjectionFacts | undefined,
  settled: boolean, owed: ReadonlySet<string> | undefined,
): OpRow[] {
  const callOrder = job.callOrder.slice();
  const names = new Map(job.names);
  const inputs = new Map(job.inputs);
  for (const p of live ?? []) {
    if (p.kind === 'tool' && !names.has(p.callId)) {
      names.set(p.callId, p.name);
      callOrder.push(p.callId);
    }
    if (p.kind === 'tool' && p.argsDone && p.rawInput === undefined) inputs.set(p.callId, p.input);
  }
  // What a landed write stored before calls were measured stands for where its arguments name no place.
  const painted = job.region && {
    origin: { x: job.region.x1, y: job.region.y1 }, width: job.region.x2 - job.region.x1 + 1, height: job.region.y2 - job.region.y1 + 1,
  };
  return callOrder.map((callId) => {
    const name = names.get(callId) ?? '';
    const result = job.results.get(callId);
    const skipped = job.skippedCallIds.has(callId);
    const words = job.wordsCallIds.has(callId);
    // A call its held job has not started and still owes outranks how the hold left its question.
    const status = owed?.has(callId) === true && result === undefined && !skipped && !words
      ? 'owed'
      : opStatus(job.pendingGateCallIds.has(callId), skipped, words, result, settled);
    const row: OpRow = {
      callId, name, status,
      summary: result ? resultLine(result) : '',
      // Persisted result stamps take precedence; the tool facts cover unstamped and in-flight calls.
      isRead: result?.write !== undefined ? !result.write || onlyRead(result) : facts?.access(name) === 'read',
    };
    const stage = job.stageByCall.get(callId);
    const input = inputs.get(callId);
    if (input && Object.keys(input).length > 0) {
      row.input = input;
      const footprint = facts?.footprint(input);
      if (footprint) row.footprint = footprint;
    }
    if (result && !job.undone.has(callId)) {
      const changed = result.detail?.history ? result.detail.changed : retainedWrite(result) ? row.footprint ?? painted : undefined;
      if (changed) row.changed = changed;
    }
    const checkpoint = job.checkpointByCall.get(callId);
    if (checkpoint !== undefined) row.checkpointIndex = checkpoint;
    // A call the log has not registered yet, a live turn's, is filed under the stage being worked.
    if (job.plan) row.stageIndex = stage ?? Math.min(job.plan.currentIndex, job.plan.stages.length - 1);
    if (result?.detail) row.detail = result.detail;
    // Persisted logs omit rendered images and retain only the result summary.
    const picture = result?.image ?? result?.scene;
    if (picture !== undefined) row.image = picture;
    // A successful skill row uses its localized title chip instead of the raw result line.
    if (result?.detail?.skill && !result.isError) { row.skill = result.detail.skill; row.summary = ''; }
    return row;
  });
}

/** The latest sentence a turn says: its last text part that holds any words. */
export function saidIn(parts: readonly Part[] | undefined): TextPart | undefined {
  return parts?.filter((p): p is TextPart => p.kind === 'text' && p.text.trim() !== '').pop();
}

/** Counts reasoning characters in one committed or live turn. */
export function thoughtOf(parts: readonly Part[]): number {
  let chars = 0;
  for (const p of parts) if (p.kind === 'reasoning') chars += thoughtSize(p);
  return chars;
}

/** Joins visible reasoning text, or returns undefined for hidden or empty reasoning. */
export function thoughtTextOf(parts: readonly Part[]): string | undefined {
  const text = parts
    .filter((p): p is Extract<Part, { kind: 'reasoning' }> => p.kind === 'reasoning')
    .map((p) => p.text)
    .join('\n\n')
    .trim();
  return text.length > 0 ? text : undefined;
}

/** Adds persisted truncation deltas to the exact text length displayed by the thought box. */
export function markChars(parts: readonly Part[], text: string): number {
  let cut = 0;
  for (const p of parts) {
    if (p.kind !== 'reasoning' || p.chars === undefined) continue;
    cut += Math.max(0, p.chars - p.text.length);
  }
  return text.length + cut;
}

/** Builds the shared panel view for an active or settled job, including kind and celebration state. */
export function settle(
  job: JobBuilder, end: { outcome: JobOutcome; summary?: string; question?: boolean; undoIndex?: number; stoppedBy?: JobStopCause } | undefined,
  steers: { recalled: ReadonlySet<number>; steerBySeq: ReadonlyMap<number, string> },
  extra: { live?: readonly Part[]; facts?: ProjectionFacts; /** The calls a held job still owes. */ owed?: ReadonlySet<string> } = {},
): JobView {
  const { recalled, steerBySeq } = steers;
  const { live, facts, owed } = extra;
  const view: JobView = {
    orderSeq: job.orderSeq, orderText: job.orderText, orderAt: job.orderAt,
    ops: buildOps(job, live, facts, end !== undefined, owed),
    // Questions left open at settlement remain in history as unanswered, not actionable gates.
    asks: job.asks.map((ask) => (end !== undefined && ask.verdict === undefined
      ? { ...ask, verdict: 'unanswered' as const }
      : ask)),
    steerNotes: job.steerNoteSeqs.filter((seq) => !recalled.has(seq)).map((seq) => steerBySeq.get(seq) ?? ''),
    checkpoints: job.checkpoints,
    stamps: job.stamps,
    celebrate: end?.outcome === 'done' && job.writeApplied && end.question !== true,
    skills: job.skills,
    worked: { ms: job.workedMs },
  };
  if (job.plan) view.plan = job.plan;
  if (job.region) view.region = job.region;
  if (job.refusals.length > 0) view.refusals = job.refusals;
  if (job.mapId !== undefined) view.mapId = job.mapId;
  if (job.outside !== undefined) view.outside = job.outside;
  if (job.carried) view.carried = true;
  if (job.pictures) view.pictures = job.pictures;
  if (job.picturesGiven) view.picturesGiven = job.picturesGiven;
  if (job.picturesUnsent) view.picturesUnsent = job.picturesUnsent;
  const top = Math.min(end?.undoIndex ?? Infinity, job.rewoundTo ?? Infinity);
  if (top !== Infinity) view.endUndoIndex = top;
  if (end?.stoppedBy) view.stoppedBy = end.stoppedBy;
  if (end?.outcome === 'incident' && job.incident) {
    view.errorCls = job.incident.cls;
    if (job.incident.said !== undefined) view.errorSaid = job.incident.said;
    if (job.incident.on) view.failedOn = job.incident.on;
  }
  // Include the uncommitted live turn so reasoning totals update while it streams.
  const liveChars = live ? thoughtOf(live) : 0;
  const chars = job.thoughtChars + liveChars;
  if (chars > 0) {
    const liveText = live && liveChars > 0 ? thoughtTextOf(live) : undefined;
    view.thought = {
      chars,
      turns: job.thoughtTurns + (liveChars > 0 ? 1 : 0),
      marks: job.thoughtMarks,
      ms: job.thoughtMarks.reduce((sum, m) => sum + m.ms, 0),
      ...(liveText !== undefined ? { live: liveText } : {}),
    };
  }
  // The sentence a committed turn said stands until the turn arriving says one of its own.
  const says = saidIn(live);
  if (says !== undefined) {
    view.says = says.text;
    if (says.done !== true) view.saysStreaming = true;
  } else if (job.says !== undefined) {
    view.says = job.says;
  }
  if (end === undefined) return view;
  view.outcome = end.outcome;
  if (end.summary !== undefined) view.summary = end.summary;
  if (end.question === true) view.question = true;
  if (end.outcome === 'done') {
    view.kind = job.writeIssued ? 'build' : end.summary !== undefined ? 'answer' : 'quiet';
  }
  return view;
}
