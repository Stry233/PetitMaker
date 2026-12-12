/*
 * A job's record as a timeline: one beat per turn that thought, each with what it did, and between
 * them the plan's stage headings, the questions asked, the marks and the points a rewind can return to.
 * A helper's record reads the same way off its own steps and reasoning.
 */
import { PROTOCOL, type AskRecord, type JobView, type OpRow, type ThoughtTurn } from '../../../agent/panel';
import { arrivingWords, type InHand } from './now';
import { growRun, standingOf, startRun, stepTool, takenBack, type StepRun } from './steps';

/** Something the record notes beside the steps. */
export type RecordMark =
  | { mark: JobView['stamps'][number]['kind'] }
  | { mark: 'plan-revised'; stages: number }
  | { mark: 'playbook'; skill: NonNullable<OpRow['skill']> }
  | { mark: 'note' | 'refusal'; text: string };

export type TimelineItem =
  /** A step, or a run of like steps. */
  | { kind: 'steps'; key: string; run: StepRun }
  /** The picture the model was shown when it looked at the map. */
  | { kind: 'look'; key: string; src: string; taken: boolean }
  /** A hand-over to a helper. */
  | { kind: 'helper'; key: string; op: OpRow }
  /** A question that was asked and settled. */
  | { kind: 'ask'; key: string; ask: AskRecord }
  | ({ kind: 'mark'; key: string } & RecordMark)
  /** The checkpoint at this index of the job's: where a rewind returns to. */
  | { kind: 'point'; key: string; index: number };

export interface Beat {
  key: string;
  /** The plan stage that starts here. */
  heading?: { index: number; label: string };
  /** The turn's reasoning, where the turn thought. */
  turn?: ThoughtTurn;
  /** The reasoning of the turn still arriving. */
  live?: string;
  items: TimelineItem[];
}

/** What a record is read from: a job, or a helper's steps and reasoning alone. */
type RecordSource = { ops: readonly OpRow[] } & Partial<Pick<JobView, 'thought' | 'stamps' | 'asks' | 'steerNotes' | 'refusals' | 'checkpoints' | 'plan'>>;

/** A step that carries something of its own to read stands apart from its neighbours. */
function standsApart(op: OpRow): boolean {
  const standing = standingOf(op);
  return standing === 'failed' || standing === 'unmade' || op.skill !== undefined;
}

function byIndex<T extends { beforeIndex: number }>(list: readonly T[] | undefined): Map<number, T[]> {
  const at = new Map<number, T[]>();
  for (const entry of list ?? []) at.set(entry.beforeIndex, [...(at.get(entry.beforeIndex) ?? []), entry]);
  return at;
}

/** `inHand` is what the record's own head already tells, the step at work and the reasoning of the
 *  turn that has not ended, which the timeline then leaves to it: it holds only what has ended. */
export function timelineOf(job: RecordSource, inHand?: InHand): Beat[] {
  const { ops } = job;
  const turns = byIndex(job.thought?.marks);
  const stamps = byIndex(job.stamps);
  const settled = (job.asks ?? []).filter((ask) => ask.verdict !== undefined);
  const callIds = new Set(ops.map((op) => op.callId));
  const placed = settled.filter((ask) => ask.callId !== undefined && callIds.has(ask.callId));
  const askOf = new Map(placed.flatMap((ask) => (ask.call || ask.scope === 'ask' ? [] : [[ask.callId!, ask] as const])));
  /** The questions a call put to the user itself, in the order asked; one a hold closed and the job asked again stands once, by its later asking. */
  const putBy = (callId: string): AskRecord[] => {
    const own = placed.filter((ask) => ask.scope === 'ask' && ask.callId === callId);
    return own.filter((ask, i) => ask.verdict !== 'unanswered' || !own.slice(i + 1).some((later) => later.summary === ask.summary));
  };
  /** The questions a step asked about the calls inside it, each kept, in the order asked. */
  const within = (callId: string): AskRecord[] => placed.filter((ask) => ask.call !== undefined && ask.callId === callId);
  const loose = settled.filter((ask) => ask.callId === undefined || !callIds.has(ask.callId));
  // A checkpoint stands before the first step recorded after it.
  const pointAt = new Map<number, number[]>();
  (job.checkpoints ?? []).forEach((_, index) => {
    const first = ops.findIndex((op) => op.checkpointIndex === index);
    const at = first < 0 ? ops.length : first;
    pointAt.set(at, [...(pointAt.get(at) ?? []), index]);
  });
  const filings = ops.filter((op) => op.name === PROTOCOL.plan && op.status === 'ok');
  const revised = job.plan && job.plan.revision > 1 ? { at: filings[filings.length - 1]?.callId, stages: job.plan.stages.length } : undefined;

  const beats: Beat[] = [];
  let beat: Beat = { key: 'start', items: [] };
  const close = (): void => { if (beat.items.length > 0 || beat.turn || beat.heading) beats.push(beat); };
  let stage: number | undefined;
  let run: StepRun | undefined;
  const push = (item: TimelineItem): void => { beat.items.push(item); run = undefined; };

  for (let i = 0; i <= ops.length; i++) {
    for (const turn of turns.get(i) ?? []) {
      close();
      beat = { key: `turn-${turn.seq}`, ...(turn.seq === inHand?.turn?.seq ? {} : { turn }), items: [] };
      run = undefined;
    }
    (stamps.get(i) ?? []).forEach((stamp, n) => push({ kind: 'mark', key: `stamp-${stamp.kind}-${i}-${n}`, mark: stamp.kind }));
    for (const index of pointAt.get(i) ?? []) push({ kind: 'point', key: `point-${index}`, index });
    const op = ops[i];
    if (!op) break;
    if (op === inHand?.step) continue;
    const label = op.stageIndex === undefined ? undefined : job.plan?.stages[op.stageIndex]?.label;
    if (op.stageIndex !== undefined && op.stageIndex !== stage && label !== undefined) {
      stage = op.stageIndex;
      const heading = { index: stage, label };
      if (beat.items.length === 0 && !beat.heading) beat.heading = heading;
      else { close(); beat = { key: `stage-${stage}-${op.callId}`, heading, items: [] }; run = undefined; }
    }
    const ask = askOf.get(op.callId);
    if (ask) push({ kind: 'ask', key: `ask-${ask.gateId}`, ask });
    for (const inner of within(op.callId)) push({ kind: 'ask', key: `ask-${inner.gateId}`, ask: inner });
    const put = putBy(op.callId);
    for (const question of put) push({ kind: 'ask', key: `ask-${question.gateId}`, ask: question });
    // A round that was answered is told by its questions alone.
    if (put.length > 0 && op.status === 'ok') continue;
    const taken = takenBack(job, op);
    // A look is its picture alone; a step that edited the map and looked at it keeps its step, then the picture.
    if (op.image !== undefined && op.isRead) push({ kind: 'look', key: op.callId, src: op.image, taken });
    else if (op.name === PROTOCOL.delegate) push({ kind: 'helper', key: op.callId, op });
    else if (run && !standsApart(op) && run.name === stepTool(op) && run.standing === standingOf(op) && run.taken === taken) growRun(run, op);
    else {
      const next = startRun(op, taken);
      beat.items.push({ kind: 'steps', key: op.callId, run: next });
      run = standsApart(op) ? undefined : next;
      if (op.image !== undefined) push({ kind: 'look', key: `${op.callId}-look`, src: op.image, taken });
    }
    if (op.skill?.kind === 'style') push({ kind: 'mark', key: `playbook-${op.callId}`, mark: 'playbook', skill: op.skill });
    if (revised && op.callId === revised.at) push({ kind: 'mark', key: 'plan-revised', mark: 'plan-revised', stages: revised.stages });
  }
  close();

  const live = inHand ? '' : arrivingWords(job.thought);
  if (live !== '') beats.push({ key: 'live', live, items: [] });

  // What the record holds without a place among the steps closes it.
  const closing: TimelineItem[] = [
    ...loose.map((ask): TimelineItem => ({ kind: 'ask', key: `ask-${ask.gateId}`, ask })),
    ...(job.steerNotes ?? []).map((text, i): TimelineItem => ({ kind: 'mark', key: `note-${i}`, mark: 'note', text })),
    ...(job.refusals ?? []).map((text, i): TimelineItem => ({ kind: 'mark', key: `refusal-${i}`, mark: 'refusal', text })),
  ];
  if (closing.length > 0) beats.push({ key: 'closing', items: closing });
  return beats;
}

/** The keys of the items that stand after checkpoint `index`: what a rewind to it would take back. */
export function itemsAfterPoint(beats: readonly Beat[], index: number | null): ReadonlySet<string> {
  const after = new Set<string>();
  if (index === null) return after;
  let past = false;
  for (const beat of beats) {
    for (const item of beat.items) {
      if (past) after.add(item.key);
      else if (item.kind === 'point' && item.index === index) past = true;
    }
  }
  return after;
}
