/*
 * The head's status card as data. One ladder (`standing`) decides which state owns the card; the
 * hand that holds it, its paper, its word, its one fact and the character's pose are each read off
 * that one answer.
 */
import {
  type AskRecord, callerQuiet, editCount, type ErrorClass, isRewound, type JobView, keyGone, type LinkState, type PanelView, type RepairStanding,
  type SessionPhase, settledAs, type SettledAs, stallReading, timeWorked,
} from '../../../agent/panel';
import { MAX_TURN_ATTEMPTS } from '../../../agent/limits';
import type { Translate } from '../../../i18n/keys';
import type { PoseName } from '../character/poses';
import type { SetupFace, SetupStep } from '../connection/setup-parts';
import type { PaperState } from '../panel-skin';
import { fmtClock, retrySeconds } from './clock';
import { connectedAgent, PAIR_FAILURE, pairing } from './outside';
import { PHASE } from './phase';
import { takenBackCount } from './steps';
import { incidentWords, REPAIR } from './repair';
import type { I18nKey } from '../../../i18n/keys';
import type { SubtitleKey } from './subtitles';

/** Live shell context that is not part of the replayable session projection. */
export interface StatusContext {
  connected?: boolean;
  mapName?: string;
  /** Display-ready armed model name. */
  modelName?: string;
  /** Region marking, which owns the card while the map owns input. */
  marking?: 'blank' | 'painted';
  /** The settings or key entry replace the body. */
  managing?: boolean;
  /** How the standing incident's repair stands: owed, owed as a new sign-in, or made. */
  repair?: RepairStanding;
  /** The past job replacing the body. */
  reading?: JobView;
  /** The key entry step standing in the body, which the settings' card then reads. */
  setup?: SetupFace | null;
  /** How many helpers are at work. */
  helpers?: number;
  /** Multi-cell extent of the call the open question is about. */
  gateCells?: number;
  /** The connection to an agent outside the app: its pairing step owns the card while it stands, and connected,
   *  no armed model is what the next job runs on. */
  link?: LinkState;
}

/** How the newest job reads at rest: as it settled, or as the question it closed on. */
type Settled = SettledAs | 'question';

/** Which state owns the card, highest priority first. */
type Standing =
  | { kind: 'marking'; marking: 'blank' | 'painted' }
  | { kind: 'manage' }
  | { kind: 'reading'; job: JobView }
  | { kind: 'setup'; step: SetupFace }
  | { kind: 'pair'; link: Extract<LinkState, { phase: 'waiting' | 'connecting' | 'failed' }> }
  | { kind: 'asleep' }
  | { kind: 'retrying'; retry: NonNullable<PanelView['retry']> }
  | { kind: 'incident'; cls: ErrorClass; gone: boolean; job?: JobView }
  | { kind: 'allowance'; job?: JobView }
  | { kind: 'idle' }
  | { kind: 'settled'; settled: Settled; job: JobView }
  | { kind: 'phase'; phase: Exclude<SessionPhase, 'idle' | 'capped' | 'incident' | 'failed'> };

const newest = (view: PanelView): JobView | undefined => view.jobs[view.jobs.length - 1];

/** A rewound job reads rewound whatever it closed on; a closing question outranks how else it settled. */
function settledKind(job: JobView): Settled | undefined {
  const settled = settledAs(job);
  return settled !== 'rewound' && job.question === true ? 'question' : settled;
}

/** The disconnected sleep, only where no job or incident has a stronger status. */
function asleep(view: PanelView, ctx: StatusContext): boolean {
  return ctx.connected === false && !PHASE[view.phase].inFlight && view.phase !== 'incident' && view.phase !== 'failed';
}

function standing(view: PanelView, ctx: StatusContext): Standing {
  if (ctx.marking !== undefined) return { kind: 'marking', marking: ctx.marking };
  if (pairing(ctx.link)) return { kind: 'pair', link: ctx.link };
  if (ctx.managing === true) return ctx.setup ? { kind: 'setup', step: ctx.setup } : { kind: 'manage' };
  if (ctx.reading !== undefined) return { kind: 'reading', job: ctx.reading };
  if (asleep(view, ctx)) return { kind: 'asleep' };
  const { phase } = view;
  const job = newest(view);
  if (phase === 'retrying' && view.retry) return { kind: 'retrying', retry: view.retry };
  if (phase === 'incident' || phase === 'failed') {
    const cls = job?.errorCls ?? 'unknown';
    return { kind: 'incident', cls, gone: keyGone(view, ctx.connected !== false, cls), ...(job ? { job } : {}) };
  }
  if (phase === 'capped') return { kind: 'allowance', ...(job ? { job } : {}) };
  if (phase === 'idle') {
    const settled = job ? settledKind(job) : undefined;
    return job && settled ? { kind: 'settled', settled, job } : { kind: 'idle' };
  }
  return { kind: 'phase', phase };
}

/** The word of a job held on an error, whatever its cause. */
const GENERIC_ERROR: I18nKey = 'agent.status_incident';

/** The pose of the settings and of a key entry step that calls for no other. */
const SETTINGS_POSE: PoseName = 'keylean';

/** Paper, pose and copy for each key entry step; before a key is typed the card names the settings. */
const SETUP_FACE: Record<SetupStep, { paper: PaperState; pose: PoseName; word: I18nKey; fact?: SubtitleKey }> = {
  awake: { paper: 'idle', pose: SETTINGS_POSE, word: 'agent.status_connection', fact: 'agent.status_setup_show_key' },
  typing: { paper: 'idle', pose: SETTINGS_POSE, word: 'agent.status_setup_reading', fact: 'agent.status_setup_watching' },
  shaped: { paper: 'work', pose: SETTINGS_POSE, word: 'agent.status_setup_reading', fact: 'agent.status_setup_shaped' },
  unknown: { paper: 'ask', pose: 'asking', word: 'agent.status_setup_new', fact: 'agent.setup_row_whose' },
  refused: { paper: 'danger', pose: 'trouble', word: 'agent.status_setup_refused', fact: 'agent.status_setup_paste_again' },
  endpoint: { paper: 'idle', pose: SETTINGS_POSE, word: 'agent.status_setup_point_me' },
};

/** Whether a settled question with no applied edits still waits on an answer. */
function openQuestion(stand: Standing): boolean {
  return stand.kind === 'settled' && stand.settled === 'question' && editCount(stand.job) === 0;
}

/** Whether Stop stands on the card: the loop owns a job, and no other surface owns the card. */
export function stopStands(view: PanelView, ctx: StatusContext = {}): boolean {
  const stand = standing(view, ctx);
  return (stand.kind === 'retrying' || stand.kind === 'phase') && PHASE[view.phase].inFlight;
}

/** How an error's repair stands: nothing counts as fixed while no connection is in place. */
function repairOf(ctx: StatusContext): RepairStanding {
  return ctx.connected === false ? 'owed' : ctx.repair ?? 'owed';
}

/** A context-specific pose, or null where the session phase owns the pose. */
export function statusPose(view: PanelView, ctx: StatusContext = {}): PoseName | null {
  const stand = standing(view, ctx);
  if (stand.kind === 'marking') return 'watching';
  if (stand.kind === 'manage') return SETTINGS_POSE;
  if (stand.kind === 'setup') return SETUP_FACE[stand.step.step].pose;
  if (stand.kind === 'pair') return stand.link.phase === 'failed' ? 'trouble' : SETTINGS_POSE;
  // An error whose cause is fixed reads as fixed on the card, and she wears that reading's pose with it.
  if (stand.kind === 'incident' && !stand.gone && repairOf(ctx) === 'fixed') return 'pleased';
  return openQuestion(stand) ? 'asking' : null;
}

/** The card: who holds it, its paper, one word for the state and one fact. */
export interface Status {
  /** A change of hands turns the card over; anything else repaints in place. */
  hand: string;
  paper: PaperState;
  word: string;
  fact?: string;
}

/** The ask behind the open question the job has waited on longest. */
function openAsk(view: PanelView): AskRecord | undefined {
  const gate = view.gates?.[0];
  return gate === undefined ? undefined : view.current?.asks.find((ask) => ask.gateId === gate.gateId);
}

/** The time `job` has worked by `now`, as the card says it. */
function worked(job: JobView | undefined, now: number): string | undefined {
  return job ? fmtClock(timeWorked(job, now) / 1000) ?? undefined : undefined;
}

/** The fact of a job at its turn allowance: the stages its plan still owes, else the time it worked. */
function owedFact(job: JobView | undefined, now: number, t: Translate): Pick<Status, 'fact'> {
  const left = job?.plan ? Math.max(0, job.plan.stages.length - job.plan.doneCount) : 0;
  const fact = left > 0 ? t('agent.status_stages_left', { n: left }) : worked(job, now);
  return fact !== undefined ? { fact } : {};
}

/** The fact of a job stopped or ended partway: whether the map keeps edits of it. */
function keptFact(job: JobView | undefined, t: Translate): string {
  return t(job !== undefined && editCount(job) > 0 ? 'agent.status_edits_kept' : 'agent.status_no_edits');
}

/** The fact of a rewound job: how many of its steps the rewind took off the map. */
function rewoundFact(job: JobView | undefined, t: Translate): Pick<Status, 'fact'> {
  const steps = job ? takenBackCount(job) : 0;
  return steps > 0 ? { fact: t('agent.dc_steps', { n: steps }) } : {};
}

/** What the open question asks, and its size: a plan's stages, a change's cells. */
function askedStatus(view: PanelView, ctx: StatusContext, t: Translate): Pick<Status, 'word' | 'fact'> {
  const ask = openAsk(view);
  if (ask?.scope === 'plan') {
    const stages = ask.stages?.length ?? 0;
    return { word: t('agent.status_ask_plan'), ...(stages > 0 ? { fact: t('agent.plan_gate_stages', { n: stages }) } : {}) };
  }
  if (ask?.quickAnswers) return { word: t('agent.status_ask_answer') };
  return { word: t('agent.status_ask_change'), ...(ctx.gateCells !== undefined ? { fact: t('units.cells', { n: ctx.gateCells }) } : {}) };
}

function runningStatus(view: PanelView, ctx: StatusContext, now: number, liveAt: number, t: Translate): Pick<Status, 'word' | 'fact'> {
  // No provider's reply is awaited in a job an agent outside the app works: its next call is.
  const awaited = callerQuiet(view, now) !== null;
  const silence = awaited ? null : stallReading(view, liveAt, now);
  if (silence !== null) return { word: t('agent.status_waiting_reply'), fact: t('agent.status_stall', { t: fmtClock(silence / 1000) ?? '' }) };
  const helpers = ctx.helpers ?? 0;
  const time = worked(view.current, now);
  const edits = view.current ? editCount(view.current) : 0;
  const fact = time === undefined ? undefined
    : edits > 0 ? t('agent.status_worked_edits', { time, n: edits }) : t('agent.status_worked_no_edits', { time });
  return {
    word: awaited ? t('agent.status_outside_wait') : helpers > 0 ? t('agent.status_helpers', { n: helpers }) : t(PHASE[view.phase].word),
    ...(fact !== undefined ? { fact } : {}),
  };
}

function settledStatus(settled: Settled, job: JobView, now: number, t: Translate): Pick<Status, 'word' | 'fact'> {
  const time = worked(job, now);
  const timeFact = time !== undefined ? { fact: time } : {};
  switch (settled) {
    case 'built': return { word: t('agent.status_done'), ...timeFact };
    case 'answer': return { word: t('agent.status_answered'), ...timeFact };
    case 'quiet': return { word: t('agent.status_ended'), fact: t('agent.status_nothing_said') };
    case 'rewound': return { word: t('agent.history_rewound'), ...rewoundFact(job, t) };
    case 'question':
      // A closing question after completed work reports the work; one with no edits still waits on its answer.
      return editCount(job) > 0
        ? { word: t('agent.status_done'), fact: t('agent.status_one_question') }
        : { word: t('agent.status_ask_answer') };
  }
}

/** The state's own card. */
export function statusOf(view: PanelView, ctx: StatusContext, now: number, liveAt: number, t: Translate): Status {
  const stand = standing(view, ctx);
  switch (stand.kind) {
    case 'marking':
      return { hand: 'marking', paper: 'think', word: t('agent.status_marking'), fact: t(stand.marking === 'painted' ? 'agent.status_marking_down' : 'agent.status_marking_sub') };
    case 'manage':
      // The settings of an agent outside the app hold no model or key to name.
      return {
        hand: 'settings', paper: 'idle', word: t('agent.status_connection'),
        ...(connectedAgent(ctx.link) === undefined ? { fact: t('agent.status_connection_next_job') } : {}),
      };
    case 'reading': {
      // A past job says how long it took, or that it was rewound.
      const time = worked(stand.job, now);
      const fact = isRewound(stand.job) ? t('agent.history_rewound') : time !== undefined ? t('agent.status_took', { time }) : undefined;
      return { hand: 'past', paper: 'idle', word: t('agent.status_reading_record'), ...(fact ? { fact } : {}) };
    }
    case 'setup': {
      const row = SETUP_FACE[stand.step.step];
      const params = { name: stand.step.name ?? '' };
      const fact = row.fact ? t(row.fact, params) : stand.step.name;
      // Key entry is the settings' own view, so the card repaints between them and does not turn.
      return { hand: 'settings', paper: row.paper, word: t(row.word, params), ...(fact ? { fact } : {}) };
    }
    case 'pair': {
      // The pairing step is the settings' own view, as key entry is: the card repaints and does not turn.
      const { link } = stand;
      if (link.phase === 'failed') return { hand: 'settings', paper: 'danger', word: t('agent.status_pair_failed'), fact: t(PAIR_FAILURE[link.why].fact) };
      if (link.phase === 'connecting') return { hand: 'settings', paper: 'work', word: t('agent.status_pair_connecting') };
      return { hand: 'settings', paper: 'idle', word: t('agent.status_pair'), fact: t('agent.status_pair_enter') };
    }
    case 'asleep':
      return { hand: 'asleep', paper: 'idle', word: t('agent.status_disconnected'), fact: t('agent.status_no_key') };
    case 'retrying': {
      const { attempt, cls, delayMs } = stand.retry;
      // A network retry waits for the connection, with no clock to count down.
      const timed = cls !== 'network' && delayMs > 0;
      return {
        hand: 'running', paper: 'wait', word: t(REPAIR[cls].retryWord),
        fact: timed ? t('agent.status_retry_in', { s: retrySeconds(stand.retry, now), a: attempt, m: MAX_TURN_ATTEMPTS }) : t('agent.status_try_of', { n: attempt, m: MAX_TURN_ATTEMPTS }),
      };
    }
    case 'incident': {
      const { cls } = stand;
      const repair = repairOf(ctx);
      const cause: I18nKey = stand.gone ? 'agent.status_err_key_missing' : incidentWords(cls, repair).errorWord;
      // The word says that the job is held on an error and the fact what went wrong; an error since fixed, or one with no cause to name, is the word alone.
      const named = repair !== 'fixed' && cause !== GENERIC_ERROR;
      return {
        hand: stand.gone ? 'error:gone' : `error:${repair}`,
        paper: repair === 'fixed' ? 'idle' : REPAIR[cls].exhausted ? 'wait' : 'danger',
        word: t(named ? GENERIC_ERROR : cause),
        ...(named ? { fact: t(cause) } : {}),
      };
    }
    case 'allowance':
      return { hand: 'held:allowance', paper: PHASE.capped.paper, word: t(PHASE.capped.word), ...owedFact(stand.job, now, t) };
    case 'idle': {
      // With no job to report, the card says what the next order runs on.
      // An agent outside the app runs on a model of its own, which the panel is not told.
      const model = connectedAgent(ctx.link) === undefined ? ctx.modelName : undefined;
      const fact = model ?? (ctx.mapName ? t('agent.status_on_map', { name: ctx.mapName }) : undefined);
      return { hand: 'idle', paper: 'idle', word: t('agent.status_idle'), ...(fact ? { fact } : {}) };
    }
    case 'settled':
      return {
        hand: `settled:${stand.settled}`,
        paper: openQuestion(stand) ? 'ask' : stand.settled === 'rewound' ? 'stop' : 'idle',
        ...settledStatus(stand.settled, stand.job, now, t),
      };
    case 'phase':
      break;
  }
  const { phase } = stand;
  if (phase === 'gated') return { hand: 'asking', paper: 'ask', ...askedStatus(view, ctx, t) };
  if (phase === 'stopped') {
    return { hand: 'held:stopped', paper: PHASE.stopped.paper, word: t(view.held?.by === 'reload' ? 'agent.status_stopped_partway' : 'agent.status_stopped'), fact: keptFact(view.current, t) };
  }
  if (phase === 'ended') {
    const job = newest(view);
    const rewound = job !== undefined && isRewound(job);
    return {
      hand: rewound ? 'settled:rewound' : 'settled:ended', paper: PHASE.ended.paper,
      word: t(rewound ? 'agent.history_rewound' : 'agent.status_ended'),
      ...(rewound ? rewoundFact(job, t) : { fact: keptFact(job, t) }),
    };
  }
  return { hand: 'running', paper: PHASE[phase].paper, ...runningStatus(view, ctx, now, liveAt, t) };
}
