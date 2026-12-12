/* A job's steps as its stage and its record read them: how each stands, and a run of like steps as one. */
import { displayAgentText, PROTOCOL, unionBox, workTools, type CellBox, type JobView, type OpRow, type PanelView } from '../../../agent/panel';
import type { I18nKey, Translate } from '../../../i18n/keys';
import { refusalKey, ruleReason } from '../../../i18n/terms/rule-copy';

/** How a step stands: at work, done, failed (sent back, put back or kept inside the region), or
 *  never made (declined, answered in words, still asked about, cut short by the job's end). */
export type StepStanding = 'run' | 'ok' | 'failed' | 'unmade';

const STANDING: Record<OpRow['status'], StepStanding> = {
  run: 'run', ok: 'ok', error: 'failed', blocked: 'failed', revert: 'failed',
  skipped: 'unmade', words: 'unmade', cut: 'unmade', owed: 'unmade', 'pending-gate': 'unmade',
};

export function standingOf(op: Pick<OpRow, 'status'>): StepStanding {
  return STANDING[op.status];
}

/** The steps a job may read, with the marks of the checkpoints a rewind has taken back. */
export type StepSource = { ops: readonly OpRow[] } & Partial<Pick<JobView, 'checkpoints'>>;

/** The step at work, if one is. A hand-over is its helpers' work and is never the step in hand. */
export function stepAtWork(source: Pick<StepSource, 'ops'>): OpRow | undefined {
  return source.ops.find((op) => standingOf(op) === 'run' && op.name !== PROTOCOL.delegate);
}

/** Whether a recorded rewind took `op` back: its checkpoint, or one before it, was rewound. */
export function takenBack(job: StepSource, op: OpRow): boolean {
  return op.checkpointIndex !== undefined && job.checkpoints?.[op.checkpointIndex]?.rewound === true;
}

/** How many of the job's steps a rewind took back. */
export function takenBackCount(job: StepSource): number {
  return job.ops.filter((op) => takenBack(job, op)).length;
}

/** What the job's standing steps changed, in words, then how many failed and how many were taken back. */
function changeParts(job: StepSource, t: Translate): string[] {
  const kept = job.ops.filter((op) => !takenBack(job, op));
  const figure = { cells: kept.reduce((n, op) => n + (op.detail?.cells ?? 0), 0), objects: kept.reduce((n, op) => n + (op.detail?.objects ?? 0), 0) };
  const failed = job.ops.filter((op) => standingOf(op) === 'failed').length;
  const taken = takenBackCount(job);
  return [
    ...figureParts(figure, t),
    failed > 0 ? t('agent.steps_failed', { n: failed }) : '',
    taken > 0 ? t('agent.steps_taken_back', { n: taken }) : '',
  ].filter((part) => part !== '');
}

/** The job's steps in figures: how many, then what they changed and what became of them. */
function stepsCaption(job: StepSource, t: Translate): string[] {
  const count = job.ops.length;
  if (count === 0) return [t('agent.steps_none')];
  const failed = job.ops.filter((op) => standingOf(op) === 'failed').length;
  // Where every step failed or was taken back, that count is the step count.
  return [...(takenBackCount(job) < count && failed < count ? [t('agent.dc_steps', { n: count })] : []), ...changeParts(job, t)];
}

/** The same beside figure cells that already state the step count: what the steps changed and what became of them. */
export function changesCaption(job: StepSource, t: Translate): string[] {
  return changeParts(job, t);
}

/** The turn a job in hand is on and its allowance, as `PanelView.turn` counts them. */
export type TurnInHand = NonNullable<PanelView['turn']>;

/** Facts as one run of words in the reader's language (`parts/step-words.ts:StepWords.join`). */
type Join = (parts: readonly string[]) => string;

/** A job in hand in one sentence: the turn it is on out of its allowance and how many steps it has
 *  taken, or its turn alone before its first step. */
function turnAndSteps(job: Pick<StepSource, 'ops'>, turn: TurnInHand, t: Translate): string {
  const count = job.ops.length;
  if (count === 0) return t('agent.helper_turn', { n: turn.n, m: turn.of });
  return t('agent.steps_on_turn', { n: turn.n, m: turn.of, steps: t('agent.dc_steps', { n: count }) });
}

/** The line over a job's steps: its turn and its step count while it is in hand, which fit the line
 *  beside the control in every language, and the steps in figures once it has no turn. */
export function stepsLine(job: StepSource, turn: TurnInHand | undefined, t: Translate, join: Join): string {
  return turn ? turnAndSteps(job, turn, t) : join(stepsCaption(job, t));
}

/** The note beside a process record's title: the job's turn and its step count while it is in hand,
 *  and the turns counted and the step count once it has ended. */
export function processNote(job: Pick<JobView, 'ops' | 'thought'>, turn: TurnInHand | undefined, t: Translate, join: Join): string {
  if (turn) return turnAndSteps(job, turn, t);
  const turns = job.thought?.turns ?? 0;
  return join([turns > 0 ? t('agent.dc_turns', { n: turns }) : '', t('agent.dc_steps', { n: job.ops.length })]);
}

/** The tool a step reads as: its own, or for a step of several calls the one that names what it did. */
export function stepTool(op: Pick<OpRow, 'name' | 'detail'>): string {
  return workTools(op.detail?.work)[0] ?? op.name;
}

/** Consecutive steps that read as one tool and stand alike, in one plan stage. */
export interface StepRun {
  /** The first call's id: stable while the run grows. */
  key: string;
  /** The tool the run's steps read as (`stepTool`). */
  name: string;
  standing: StepStanding;
  ops: OpRow[];
  cells: number;
  objects: number;
  /** The cells the run's calls name, as one box. */
  box?: CellBox;
  stage?: number;
  /** The newest picture the model was shown in this run. */
  image?: string;
  /** A rewind took these steps back. */
  taken: boolean;
}

/** A run of the one step `op`. */
export function startRun(op: OpRow, taken: boolean): StepRun {
  return {
    key: op.callId, name: stepTool(op), standing: standingOf(op), ops: [op], taken,
    cells: op.detail?.cells ?? 0, objects: op.detail?.objects ?? 0,
    ...(op.footprint ? { box: op.footprint } : {}),
    ...(op.stageIndex !== undefined ? { stage: op.stageIndex } : {}),
    ...(op.image !== undefined ? { image: op.image } : {}),
  };
}

/** Takes `op` into `run`. */
export function growRun(run: StepRun, op: OpRow): void {
  run.ops.push(op);
  run.cells += op.detail?.cells ?? 0;
  run.objects += op.detail?.objects ?? 0;
  const box = unionBox([run.box, op.footprint]);
  if (box) run.box = box;
  if (op.image !== undefined) run.image = op.image;
}

/** The job's steps as runs, oldest first. */
export function stepRuns(job: StepSource): StepRun[] {
  const runs: StepRun[] = [];
  for (const op of job.ops) {
    const taken = takenBack(job, op);
    const last = runs[runs.length - 1];
    const like = last && last.name === stepTool(op) && last.standing === standingOf(op) && last.stage === op.stageIndex && last.taken === taken;
    if (like) growRun(last, op);
    else runs.push(startRun(op, taken));
  }
  return runs;
}

/** One token of a run: the tool it draws and how many calls it stands for. */
export interface RunPart { key: string; name: string; calls: number }

/** A run as the tokens it shows: one step of several calls as each tool its calls ran, in the order they first ran, and any
 *  other run as itself. */
export function runParts(run: StepRun): RunPart[] {
  const work = run.ops.length === 1 ? run.ops[0]!.detail?.work : undefined;
  if (!work || work.length < 2) return [{ key: run.key, name: run.name, calls: run.ops.length }];
  return work.map((entry) => ({ key: `${run.key} ${entry.name}`, name: entry.name, calls: entry.calls }));
}

/** The changed cells and objects as counts, the larger kinds first; empty where nothing changed. */
export function figureParts(figure: { cells: number; objects: number }, t: Translate): string[] {
  return [
    figure.objects > 0 ? t('units.objects', { n: figure.objects }) : '',
    figure.cells > 0 ? t('units.cells', { n: figure.cells }) : '',
  ].filter((part) => part !== '');
}

/** Whether a step that failed left edits on the map: a step of several calls that stopped after some had landed. */
function stoppedPartway(op: OpRow): boolean {
  return op.status === 'error' && op.detail?.work !== undefined && (op.detail.cells ?? 0) + (op.detail.objects ?? 0) > 0;
}

/** The word for how a step that did not simply succeed came out, or undefined where the counts say it all. */
export function outcomeKey(op: OpRow): I18nKey | undefined {
  switch (op.status) {
    case 'blocked': return 'agent.op_chip_region';
    case 'revert': return op.detail?.partialRevert ? 'agent.op_chip_partial' : 'agent.op_chip_put_back';
    case 'error': return op.detail?.loopNote ? 'agent.op_chip_unreadable' : stoppedPartway(op) ? 'agent.op_chip_partial' : 'agent.step_failed';
    case 'skipped': return op.detail?.withheld ? 'agent.op_chip_withheld' : 'agent.op_chip_declined';
    case 'words': return 'agent.op_chip_words';
    case 'cut': return 'agent.step_cut';
    case 'owed': return 'agent.step_owed';
    case 'pending-gate': return 'agent.step_asked';
    default: return undefined;
  }
}

/** Why a step that failed did so, in the reader's language: the rule it broke where its result names
 *  one. Undefined for a step that has nothing to add to its outcome word. */
export function stepReason(op: OpRow, t: Translate): string | undefined {
  const first = op.detail?.violations?.[0];
  const said = first === undefined ? undefined : ruleReason(t, refusalKey(first.message), first.params);
  // A rule this build cannot say keeps the model-facing wording out of the record.
  const rule = said === undefined || said === first?.message ? undefined : displayAgentText(said, t);
  if (op.status === 'blocked') return t('agent.op_detail_region');
  if (op.status === 'revert') {
    if (op.detail?.partialRevert) return rule === undefined ? t('agent.op_detail_partial') : t('agent.op_detail_partial_rule', { text: rule });
    return rule === undefined ? t('agent.op_reverted_reason') : t('agent.op_detail_put_back', { text: rule });
  }
  if (op.status === 'error') {
    if (rule !== undefined) return t('agent.op_detail_sent_back', { text: rule });
    return !op.detail?.loopNote && stoppedPartway(op) ? t('agent.op_detail_stopped') : undefined;
  }
  return undefined;
}
