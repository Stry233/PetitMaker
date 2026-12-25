import type { ChildOpStatus, ErrorClass, GateAnswer, JobOutcome, JobStopCause, SessionEvent, SkillKind, StopReason, ToolResultDetail, TurnQuirk } from '../core/types';
import {
  type Check, isBoolean as boolean, isFiniteNumber as number, isRecord as record, isSafeIndex as index, isString as string,
  listOf as list, member, optional, shapeOf as shape, valuesOf as values,
} from '../../core/base/guards';

type Fields = Record<string, Check>;
type EventField<K extends SessionEvent['kind'], F extends string> = Extract<SessionEvent, { kind: K }>[F & keyof Extract<SessionEvent, { kind: K }>] & string;

const ERROR_CLASSES: Record<ErrorClass, true> = {
  auth: true, quota: true, 'rate-limit': true, overloaded: true, network: true, cors: true, 'local-network': true,
  overflow: true, abort: true, config: true, model: true, account: true, unknown: true,
};
const errorClass = member(ERROR_CLASSES);
const skillKind = member<SkillKind>({ method: true, style: true });
const childStatus = member<ChildOpStatus>({ ok: true, error: true, revert: true });
const stopReason = member<StopReason>({ stop: true, 'tool-calls': true, length: true, error: true, aborted: true, refused: true });
const turnQuirk = member<TurnQuirk>({ 'tool-call-as-prose': true });
const gateScope = member<EventField<'gateAsked', 'scope'>>({ tool: true, plan: true, ask: true });
const gateAnswer = member<GateAnswer>({ allow: true, 'allow-rest': true, 'allow-always': true, skip: true, words: true });
const checkpointLabel = member<EventField<'checkpoint', 'label'>>({ job: true, stage: true, write: true });
const noteTag = member<EventField<'systemNote', 'note'>>({
  delivery: true, review: true, 'plan-close': true, 'plan-sketch': true, 'picture-shed': true, 'picture-blocked': true,
});
const jobOutcome = member<JobOutcome>({ done: true, capped: true, aborted: true, incident: true });
const stopCause = member<JobStopCause>({ 'map-left': true, 'map-taken': true, reload: true, 'key-removed': true, refused: true });
const failedOn = shape({ provider: string, model: string, endpoint: optional(string), region: optional(number), keyStamp: number, answered: optional(number) });
const turnError = shape({ cls: errorClass, detail: string, retryAfterMs: optional(number), status: optional(number) });
const rect = shape({ x1: number, y1: number, x2: number, y2: number });
const skill = shape({ name: string, kind: skillKind, title: string });
const stage = shape({ label: string });
const cellBox = shape({ origin: shape({ x: number, y: number }), width: index, height: index });
const detailFields: { [K in keyof ToolResultDetail]-?: Check } = {
  cells: optional(index), objects: optional(index), reverted: optional(boolean), regionBlocked: optional(boolean),
  partialRevert: optional((v) => v === true), banner: optional((v) => v === true), skill: optional(skill),
  verified: optional((v) => v === true), sketched: optional((v) => v === true),
  work: optional(list(shape({
    name: string, write: optional((v) => v === true), calls: index, cells: index, objects: index, items: optional(list(string)),
  }))),
  damper: optional((v) => v === true), repeatRefused: optional((v) => v === true), loopNote: optional((v) => v === true),
  withheld: optional((v) => v === true), deferred: optional((v) => v === true),
  halted: optional(member<NonNullable<ToolResultDetail['halted']>>({ declined: true, stopped: true })),
  childOps: optional(list(shape({ name: string, status: childStatus, skill: optional(skill) }))),
  childError: optional(errorClass),
  // A helper's trail is a log of its own, held to the same checks as the log that keeps it.
  helper: optional(shape({
    label: string, task: string, turns: index, events: (v) => validStoredEvents(v),
    area: cellBox,
  })),
  violations: optional(list(shape({
    ruleId: string, message: string, params: optional(values((v) => string(v) || number(v))),
  }))),
  history: optional(shape({ from: index, to: index })),
  changed: optional(cellBox),
};
const part: Check = (v) => {
  if (!record(v)) return false;
  switch (v.kind) {
    case 'text': return string(v.text) && boolean(v.done);
    case 'reasoning': return string(v.text) && boolean(v.done) && optional(index)(v.chars);
    case 'tool': return string(v.callId) && string(v.name) && record(v.input) && boolean(v.argsDone) && optional(string)(v.rawInput);
    default: return false;
  }
};

/** Validate stored payloads before projections or resumption can interpret them as events. */
const EVENT_FIELDS: Record<SessionEvent['kind'], Fields> = {
  order: {
    text: string, mapContext: string, mapId: optional(string), forkedAt: optional(index), outside: optional(string),
    carried: optional((v) => v === true),
    region: optional((v) => rect(v) && record(v) && index(v.count) && optional(list(index))(v.spans)),
    pictures: optional(list(shape({ from: (v) => v === 'file' || v === 'view', image: optional(string) }))),
  },
  assistant: {
    parts: list(part), stop: stopReason,
    usage: optional(shape({ input: number, output: number, cacheRead: optional(number), cacheWrite: optional(number) })),
    error: optional(turnError), rawModel: optional(string), quirks: optional(list(turnQuirk)),
    local: optional((v) => v === true),
  },
  toolResult: {
    callId: string, name: string, content: string, isError: boolean, image: optional(string), scene: optional(string),
    detail: optional(shape(detailFields)), write: optional(boolean), turnSeq: optional(index),
  },
  steer: { text: string },
  steerRecalled: { steerSeq: index, returned: optional((v) => v === true) },
  steerDelivered: { steerSeq: index },
  gateAsked: {
    gateId: string, scope: gateScope, callId: optional(string), summary: string, turnSeq: optional(index),
    quickAnswers: optional(list(string)), options: optional(list(shape({ cap: string, rect: optional(rect) }))),
    offersRest: optional((v) => v === true),
    call: optional(shape({ name: string, input: record })),
  },
  gateAnswered: { gateId: string, answer: gateAnswer, words: optional(string) },
  noteRefused: { steerSeq: optional(index), gateId: optional(string), reply: string },
  plan: { stages: list(stage), revision: index },
  stage: { index },
  checkpoint: { undoIndex: index, label: checkpointLabel, stageIndex: optional(index) },
  pauseRequested: {},
  paused: { by: optional(stopCause) },
  resumed: { note: optional(string), memoryLost: optional((v) => v === true) },
  systemNote: { text: string, note: noteTag },
  retry: { attempt: index, cls: errorClass, delayMs: number },
  compaction: { summary: string, retainedFromSeq: index },
  incident: { error: turnError, on: optional(failedOn) },
  replySuggested: {
    orderSeq: index, reply: string,
    usage: optional(shape({ input: number, output: number, cacheRead: optional(number), cacheWrite: optional(number) })),
  },
  jobEnd: { outcome: jobOutcome, summary: optional(string), question: optional(boolean), undoIndex: optional(index), stoppedBy: optional(stopCause) },
  rewound: { orderSeq: index, undoIndex: index },
  annotationsLayer: { shown: boolean, by: (v) => v === 'job' || v === 'user' },
};

export function validStoredEvents(events: unknown): events is SessionEvent[] {
  if (!Array.isArray(events)) return false;
  let previousSeq = 0;
  for (const event of events) {
    if (!record(event) || !index(event.seq) || !number(event.at)) return false;
    const seq = event.seq as number;
    if (seq <= previousSeq || seq >= Number.MAX_SAFE_INTEGER) return false;
    if (typeof event.kind !== 'string' || !Object.prototype.hasOwnProperty.call(EVENT_FIELDS, event.kind)) return false;
    if (!shape(EVENT_FIELDS[event.kind as SessionEvent['kind']])(event)) return false;
    previousSeq = seq;
  }
  return true;
}
