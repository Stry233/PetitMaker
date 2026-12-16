/**
 * A helper as the panel reads it. A helper is a job on its own log, so its view is the lead's
 * projection of that log (`deriveView`) with the helper's standing read off it: while it works, from
 * the log its executor publishes; once it has finished, from the record its result keeps.
 */
import { turnCount } from '../loop/job/governor';
import type { SessionLog } from '../log';
import { deriveView } from './project-view';
import type { ErrorClass, HelperIdentity, HelperRecord, Part, SessionEvent } from '../types';
import { resultHead } from './view-job';
import type { JobView, OpRow, PanelView, ProjectionFacts } from './view-types';

/** A helper at work, as its executor publishes it: who it is, its own log, the turn arriving and
 *  whether its call waits for another helper's edit to leave the map. */
export interface HelperSource {
  helper: HelperIdentity;
  log: SessionLog;
  live: readonly Part[] | null;
  waiting: boolean;
}

/**
 * Where a helper stands: `waiting` for its turn at the map, `thinking` while it waits on or
 * receives from the provider, `working` while its call runs, `asking` while it waits on the user's
 * answer, `retrying` in a backoff, then `failed` on an incident, `capped` at its turn allowance,
 * `stopped` short of its end by anything else (a stop of its job, a provider that declined) or `done`.
 */
export type HelperState = 'waiting' | 'thinking' | 'working' | 'asking' | 'retrying' | 'failed' | 'capped' | 'stopped' | 'done';

export interface HelperView extends Omit<HelperIdentity, 'turns'> {
  state: HelperState;
  /** Its turn in progress, or its last, and its allowance. */
  turn: { n: number; of: number };
  /** The backoff it waits out, while `retrying`. */
  retry?: NonNullable<PanelView['retry']>;
  /** The class of the incident it `failed` on. */
  errorCls?: ErrorClass;
  /** The tool of its call in flight. */
  doing?: string;
  /** Its steps, as the lead's rows. */
  ops: readonly OpRow[];
  /** Its reasoning, as the lead's: live text while streaming, the per-turn record after. */
  thought?: JobView['thought'];
}

function stateOf(view: PanelView, waiting: boolean): HelperState {
  if (!view.current) {
    const outcome = view.jobs[view.jobs.length - 1]?.outcome;
    return outcome === 'done' ? 'done' : outcome === 'incident' ? 'failed' : outcome === 'capped' ? 'capped' : 'stopped';
  }
  switch (view.phase) {
    case 'retrying': return 'retrying';
    case 'gated': return 'asking';
    case 'stopped': return 'stopped';
    case 'executing': return waiting ? 'waiting' : 'working';
    default: return 'thinking';
  }
}

/** The view of a helper: the lead's projection of its log, and its standing read off that. */
export function helperView(source: HelperSource, facts?: ProjectionFacts): HelperView {
  const { helper, log } = source;
  const view = deriveView(log, { ...(source.live ? { live: source.live } : {}), ...(facts ? { facts } : {}), turns: helper.turns });
  const job = view.current ?? view.jobs[view.jobs.length - 1];
  const state = stateOf(view, source.waiting);
  const used = turnCount(log, helper.turns);
  const inFlight = view.current?.ops.find((op) => op.status === 'run' || op.status === 'pending-gate');
  return {
    label: helper.label, task: helper.task, area: helper.area, state,
    turn: view.turn ?? { n: used.used, of: used.allowance },
    ...(view.retry ? { retry: view.retry } : {}),
    ...(state === 'failed' && job?.errorCls ? { errorCls: job.errorCls } : {}),
    ...(inFlight ? { doing: inFlight.name } : {}),
    ops: job?.ops ?? [],
    ...(job?.thought ? { thought: job.thought } : {}),
  };
}

/** What a record shows of a call, as one comparable value: its row's words and the cells it names. */
export type ShownCall = (name: string, input: Record<string, unknown>) => string;

/** An argument of at most this many characters of JSON is kept without asking what reads it. */
const ARGUMENT_KEPT_CHARS = 96;

/** A call's arguments as its row needs them: a long argument the row reads the same without is left out. */
function shownInput(name: string, input: Record<string, unknown>, shown: ShownCall): Record<string, unknown> {
  const whole = shown(name, input);
  let kept = input;
  for (const key of Object.keys(input)) {
    if ((JSON.stringify(input[key]) ?? '').length <= ARGUMENT_KEPT_CHARS) continue;
    const { [key]: _left, ...rest } = kept;
    if (shown(name, rest) === whole) kept = rest;
  }
  return kept;
}

function shownPart(p: Part, shown: ShownCall | undefined): Part {
  if (p.kind !== 'tool' || !shown) return p;
  // Arguments that did not parse are read by no row; only their presence is.
  if (p.rawInput !== undefined) return { ...p, rawInput: p.rawInput.slice(0, ARGUMENT_KEPT_CHARS) };
  return p.argsDone ? { ...p, input: shownInput(p.name, p.input, shown) } : p;
}

/**
 * A helper's log as its record keeps it: everything its rows and reasoning read, without what only
 * its model read (the order's words and map context, a result past the lines a row shows, a call's
 * long arguments where `shown` reads the same without them, a note's text, pictures and provider blocks).
 */
export function helperTrail(events: readonly SessionEvent[], shown?: ShownCall): SessionEvent[] {
  return events.map((e): SessionEvent => {
    switch (e.kind) {
      case 'order': return { ...e, text: '', mapContext: '' };
      case 'toolResult': {
        const { image: _image, scene: _scene, ...kept } = e;
        return { ...kept, content: resultHead(e.content).join('\n') };
      }
      case 'assistant': {
        const { raw: _raw, rawModel: _rawModel, ...kept } = e;
        return { ...kept, parts: e.parts.map((p) => shownPart(p, shown)) };
      }
      case 'systemNote': return { ...e, text: '' };
      case 'compaction': return { ...e, summary: '' };
      default: return e;
    }
  });
}

/** Each record's view, per facts value: a record never changes once its result is filed. */
const recorded = new WeakMap<HelperRecord, Map<ProjectionFacts | undefined, HelperView>>();

/** The view of a finished helper, from the record its result keeps. */
function recordedHelper(record: HelperRecord, facts?: ProjectionFacts): HelperView {
  let views = recorded.get(record);
  if (!views) { views = new Map(); recorded.set(record, views); }
  let view = views.get(facts);
  if (!view) {
    const log: SessionLog = { events: [...record.events], now: () => 0, nextSeq: record.events.length + 1, listeners: new Set() };
    view = helperView({ helper: record, log, live: null, waiting: false }, facts);
    views.set(facts, view);
  }
  return view;
}

/** The helper the call of `row` briefed: its record once the call has returned, else the one at
 *  work among `working`, by the call that started each. Undefined for a row that briefed none. */
export function helperOf(row: OpRow, working: Readonly<Record<string, HelperView>>, facts?: ProjectionFacts): HelperView | undefined {
  return row.detail?.helper ? recordedHelper(row.detail.helper, facts) : working[row.callId];
}
