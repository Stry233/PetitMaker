/* What a job or a helper is doing this moment: the step in hand or the last one, and its reasoning as one tape. */
import type { JobView, OpRow, ThoughtTurn } from '../../../agent/panel';
import type { StepWords } from '../parts/step-words';
import { stepAtWork, stepRuns, type StepRun, type StepSource } from './steps';

/** How many finished turns the tape keeps above the one arriving. */
const TAPE_TURNS = 3;

export interface ThoughtTape {
  words: string;
  /** More words may still arrive. */
  streaming: boolean;
}

/** The reasoning as one tape: the last finished turns, then the one arriving, so the words only grow
 *  at the end and nothing in view is replaced when a turn ends. */
function thoughtTape(thought: JobView['thought'] | undefined): ThoughtTape {
  const parts = (thought?.marks ?? []).map((mark) => mark.text ?? '').filter((part) => part !== '').slice(-TAPE_TURNS);
  const live = thought?.live ?? '';
  const streaming = live !== '' && parts[parts.length - 1] !== live;
  if (streaming) parts.push(live);
  return { words: parts.join('\n\n'), streaming };
}

/** The words of the turn still arriving. A turn is committed a moment before its arriving words are
 *  cleared, and those are then the last turn's own. */
export function arrivingWords(thought: JobView['thought'] | undefined): string {
  const live = thought?.live ?? '';
  return live.trim() === '' || live === thought?.marks[thought.marks.length - 1]?.text ? '' : live;
}

/** What a record's own head holds while its source is at work, which its timeline leaves to it. */
export interface InHand {
  /** The step at work. */
  step?: OpRow;
  /** The turn whose reasoning the head tells. */
  turn?: ThoughtTurn;
  /** The reasoning in hand: the words still arriving, else that turn's. */
  tape: ThoughtTape;
}

/** Reads what is in hand off `source`: the step at work, and the reasoning of the turn that has not
 *  ended, which is the one arriving, or the last committed until a step after it ends. A step that
 *  waits on an answer has not ended. */
export function inHandOf(source: { ops: readonly OpRow[]; thought?: JobView['thought'] }): InHand {
  const step = stepAtWork(source);
  const at = step ? { step } : {};
  const arriving = arrivingWords(source.thought);
  if (arriving !== '') return { ...at, tape: { words: arriving, streaming: true } };
  const marks = source.thought?.marks ?? [];
  const last = marks[marks.length - 1];
  const ended = last === undefined || source.ops.slice(last.beforeIndex).some((op) => op.status !== 'run' && op.status !== 'pending-gate');
  const words = ended ? '' : last.text ?? '';
  return { ...at, ...(words !== '' ? { turn: last } : {}), tape: { words, streaming: false } };
}

/** The model's own words for the now cell: its visible sentence while it writes one, else its
 *  reasoning; a model that shows no reasoning keeps its last sentence there. */
export function nowTape(job: Pick<JobView, 'thought' | 'says' | 'saysStreaming'>): ThoughtTape {
  const says = job.says?.trim() ?? '';
  if (says !== '' && job.saysStreaming === true) return { words: says, streaming: true };
  const tape = thoughtTape(job.thought);
  return tape.words === '' && says !== '' ? { words: says, streaming: false } : tape;
}

/** The step the now cell names: one at work, or the last run that ended; undefined before any step. */
type NowStep =
  | { at: 'step'; op: OpRow }
  | { at: 'last'; run: StepRun };

/** Reads the step in hand off `source`. */
function nowStep(source: StepSource): NowStep | undefined {
  const running = stepAtWork(source);
  if (running) return { at: 'step', op: running };
  const runs = stepRuns(source);
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    if (run.standing !== 'run' && run.standing !== 'unmade') return { at: 'last', run };
  }
  return undefined;
}

/** The step in hand as a now cell names it: the tool its glyph draws, its head and its sub-line. */
interface NowReading {
  /** The tool of the step, or null before any step. */
  name: string | null;
  head: string | null;
  sub: string;
  /** A step is at work, where otherwise the last one that ended is named. */
  stepping: boolean;
}

export function nowReading(source: StepSource, words: Pick<StepWords, 'verb' | 'target' | 'name' | 'came'>): NowReading {
  const step = nowStep(source);
  if (step?.at === 'step') return { name: step.op.name, head: words.verb(step.op.name), sub: words.target(step.op), stepping: true };
  if (step?.at === 'last') return { name: step.run.name, head: words.name(step.run), sub: words.came(step.run), stepping: false };
  return { name: null, head: null, sub: '', stepping: false };
}
