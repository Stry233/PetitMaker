/**
 * A caller outside the app at a job's seat: an agent host on the user's machine, reached through the
 * local MCP program. It sits where a model sits, behind the loop's adapter. Each call it makes arrives
 * as one turn holding that call, which the loop gates, runs and files as it does a model's, and what
 * the loop's next request would tell a model of that call (its result, the user's refusal, the words
 * they typed with it) is the caller's answer. So the caller has the tools and nothing of the loop's
 * own: the runner seats it as a seat the loop does not address (`LoopDeps.addressed`).
 *
 * The caller names no job, so the seat keeps one for it: the first call at rest begins a job, which
 * ends as done once the caller has been quiet for as long as the loop lets a model's stream stay
 * silent, and as stopped when the caller leaves or at the user's stop.
 */
import type { Adapter, ProviderMessage } from '../core/adapter';
import { MAP_LEFT, MAP_TAKEN, type JobStopCause, type StreamEvent } from '../core/types';
import { oneLine } from '../../core/base/text';
import { CALLER_QUIET_MS } from '../core/view/job-readings';
import type { HostAnswer } from './tool-host';

/** The most of its own name a caller outside the app is shown and recorded by. */
const CALLER_NAME_CHARS = 60;

/** A caller's own name for itself as the app keeps it: on one line and cut. Text from outside. */
export const callerName = (given: string): string => oneLine(given).slice(0, CALLER_NAME_CHARS);

/** Answered while the map is another job's: the in-app assistant's, running or paused. */
export function seatTaken(): string {
  return 'Not run: the PetitMaker assistant has a job of its own on this map, running or paused. Tell the user; once they have ended it in PetitMaker, call again.';
}

/** Answered to a call that reaches a tab whose map another tab took over: nothing it changed would be saved. */
export function mapOpenElsewhere(): string {
  return 'Not run: this map is open in another PetitMaker tab, so nothing changed in this tab would be saved. Tell the user; once they choose to edit the map in this tab again, read the map and call again.';
}

/** What ended a job with calls unanswered: the user's stop, another map, the caller's own withdrawal of the call the
 *  loop held, or nothing the seat knows of (a fault, or a result that halts the job). */
type Ending = JobStopCause | 'stop' | 'withdrawn' | undefined;

function endingWords(by: Ending): string {
  if (by === 'stop') return 'The user stopped this work in PetitMaker';
  if (by === MAP_LEFT) return 'The user opened another map in PetitMaker, so this work ended';
  if (by === MAP_TAKEN) return 'The user opened this map in another PetitMaker tab, so this work ended in this one';
  if (by === 'withdrawn') return 'This work ended in PetitMaker because a call of it was withdrawn (cancelled by its caller, or left unanswered until its wait ran out)';
  return 'This work ended in PetitMaker';
}
/** What the user is owed after their own stop, which no other ending asks. */
const ASK_FIRST = 'Do not go on by yourself: tell the user and ask how they want to continue.';

/** Answered to the call the loop held as its job ended. It may have run, so it is never said not to have. */
function cutShort(by: Ending): string {
  const after = by === 'stop' ? ASK_FIRST : 'Read the map again before any further call.';
  return `${endingWords(by)} before this call was answered. What the call had changed by then stays on the map. ${after}`;
}

/** Answered to a call that waited behind it, which never ran. */
function notRun(by: Ending): string {
  return `Not run: ${endingWords(by)} before this call was taken up.${by === 'stop' ? ` ${ASK_FIRST}` : ''}`;
}

const CANCELLED = 'Cancelled before it ran. Nothing was changed.';
const LEFT = 'Not run: the connection to PetitMaker has ended.';

/** What the seat asks of the runner that seats it. */
interface SeatDesk {
  /** Begins a job for the seat where the session rests, and says nothing once the seat's job runs; else the words
   *  the caller is refused with. */
  open(): string | undefined;
  /** Stops the seat's running job, as the user's stop does. */
  stop(): void;
}

export interface OutsideSeat {
  /** The loop's side: each call as a turn, and the turn without a call that ends the job. */
  adapter: Adapter;
  /** One call of the caller's, answered once its job has run or refused it; `signal` withdraws it. Never rejects. */
  call(name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<HostAnswer>;
  /** The runner's word that the seat's job left the loop: every call still unanswered is answered now. */
  settled(by: JobStopCause | 'stop' | undefined): void;
  /** The caller left: its job is stopped, and no further call is taken. */
  leave(): void;
}

interface Pending { callId: string; name: string; input: Record<string, unknown>; resolve(answer: HostAnswer): void }

/** What the request tells of the call `callId`: its result, then whatever the user said with it. */
function answerIn(messages: readonly ProviderMessage[], callId: string): HostAnswer | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role !== 'tool') continue;
    const result = message.results.find((entry) => entry.callId === callId);
    if (!result) continue;
    const said = messages.slice(i + 1).flatMap((later) => (later.role === 'user' ? [later.text] : []));
    return {
      content: [result.content, ...said].join('\n\n'), isError: result.isError,
      ...(result.image !== undefined ? { image: result.image } : {}),
    };
  }
  return undefined;
}

export function createOutsideSeat(desk: SeatDesk): OutsideSeat {
  /** The calls not yet handed to the loop, oldest first, and the one the loop holds. */
  const waiting: Pending[] = [];
  let current: Pending | undefined;
  let wake: (() => void) | undefined;
  let left = false;
  /** The caller withdrew the call the loop held, which stops its job: that stop is the caller's, not the user's. */
  let withdrew = false;
  let minted = 0;

  /** The next call, or undefined once the seat has been quiet, the caller has left or the job was stopped. */
  function next(signal: AbortSignal): Promise<Pending | undefined> {
    return new Promise((resolve) => {
      const call = waiting.shift();
      if (call || left || signal.aborted) { resolve(call); return; }
      const done = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        wake = undefined;
        resolve(signal.aborted ? undefined : waiting.shift());
      };
      const timer = setTimeout(done, CALLER_QUIET_MS);
      signal.addEventListener('abort', done, { once: true });
      wake = done;
    });
  }

  const adapter: Adapter = {
    async *stream(request, signal): AsyncGenerator<StreamEvent> {
      if (current) {
        current.resolve(answerIn(request.messages, current.callId) ?? { content: cutShort(undefined), isError: true });
        current = undefined;
      }
      const call = await next(signal);
      if (!call) { yield { t: 'done', stop: signal.aborted ? 'aborted' : 'stop' }; return; }
      current = call;
      const rawArgs = JSON.stringify(call.input);
      yield { t: 'tool-start', callId: call.callId, name: call.name };
      yield { t: 'tool-args', callId: call.callId, delta: rawArgs };
      yield { t: 'done', stop: 'tool-calls', final: [{ callId: call.callId, name: call.name, args: call.input, rawArgs }] };
    },
    listModels: async () => [],
  };

  return {
    adapter,
    call(name, input, signal) {
      if (left) return Promise.resolve({ content: LEFT, isError: true });
      if (signal?.aborted) return Promise.resolve({ content: CANCELLED, isError: true });
      const refusal = desk.open();
      if (refusal !== undefined) return Promise.resolve({ content: refusal, isError: true });
      return new Promise((resolve) => {
        const call: Pending = { callId: `outside-${++minted}`, name, input, resolve };
        waiting.push(call);
        signal?.addEventListener('abort', () => {
          const at = waiting.indexOf(call);
          if (at >= 0) { waiting.splice(at, 1); resolve({ content: CANCELLED, isError: true }); }
          // A call the loop holds cannot be cut alone: its caller ending it ends the work it belongs to.
          else if (current === call) { withdrew = true; desk.stop(); }
        }, { once: true });
        wake?.();
      });
    },
    settled(stopped) {
      // The runner knows a stop only as a stop; the seat knows where it asked for it itself.
      const by: Ending = withdrew && stopped === 'stop' ? 'withdrawn' : stopped;
      withdrew = false;
      current?.resolve({ content: left ? LEFT : cutShort(by), isError: true });
      current = undefined;
      if (waiting.length === 0) return;
      // A call that arrived as the job closed by itself begins the next one; any other end answers what waited.
      const refusal = left ? LEFT : by !== undefined ? notRun(by) : desk.open();
      if (refusal !== undefined) for (const call of waiting.splice(0)) call.resolve({ content: refusal, isError: true });
    },
    leave() {
      left = true;
      // Whether the work was whole is the caller's to say, and it is gone: its job ends as stopped, its edits kept.
      desk.stop();
    },
  };
}
