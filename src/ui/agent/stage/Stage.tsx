/*
 * A job on the stage: the order, then what its state has to show. A plan waiting for an answer stands
 * alone, and so does the order while answers to choose among wait; a job in hand or held shows its
 * tape, the step in hand, its helpers and its steps; a job that ended, finished or not, its figures
 * and then its closing words, and one taken back says so in their place; an answer its words.
 */
import type { ReactNode } from 'react';
import { editCount, isAnswerJob, PROTOCOL, readCount, timeWorked, type JobView, type SessionPhase } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { INK } from '../../design/tokens';
import { fmtClock } from '../derive/clock';
import { atWork, type JobHelper } from '../derive/helpers';
import { nowReading, nowTape } from '../derive/now';
import { orderWords } from '../derive/outside';
import { planAsked, stageReading } from '../derive/stage';
import { changesCaption, stepsLine, type TurnInHand } from '../derive/steps';
import { AnimatedGlyph } from '../glyphs/AnimatedGlyph';
import { PANEL_GAP } from '../panel-skin';
import { Fold } from '../parts/Fold';
import { ModelProse } from '../parts/model-prose';
import { StepGlyph, useKick } from '../glyphs/StepGlyph';
import { useStepWords } from '../parts/step-words';
import { FIGURES, text } from '../parts/text';
import { Figures, type Figure } from './Figures';
import { Helpers } from './Helpers';
import { NowCell } from './NowCell';
import { OrderLine } from './OrderLine';
import { PlanStages } from './PlanStages';
import { Progress } from './Progress';
import { StepsLine, StepTokens } from './Strip';

/** A finished job's closing words at rest, in lines. */
const CLOSING_LINES = 4;
/** The step glyph in the now cell, in px. */
const NOW_GLYPH = 15;
/** The gap between the steps' line and their tokens, in px. */
const STEPS_GAP = 8;
/** The steps' line and their tokens, as one block. */
const STEPS = { display: 'flex', flexDirection: 'column', gap: STEPS_GAP } as const;

interface StageProps {
  job: JobView;
  /** The session's phase while the job is the one in hand; a settled or past job has none. */
  phase?: SessionPhase;
  /** The turn the job is on out of its allowance, while it is the one in hand. */
  turn?: TurnInHand;
  now: number;
  /** The place the job works on, where the caller has a picture of it for this state. */
  picture?: ReactNode;
  /** The order was given a marked region to work in. */
  inRegion?: boolean;
  /** Answers to choose among wait in the foot: nothing is in progress, so the order they are about stands alone. */
  asking?: boolean;
  helpers: readonly JobHelper[];
  /** The past-jobs control, under a job that has ended. */
  pastJobs?: ReactNode;
  onOpenProcess(): void;
  onOpenHelper(callId: string): void;
}

/** The step in hand as the now cell names it; while helpers work and the lead has no step of its own, their work is named. */
function Now({ job, helpers, moving, onOpen }: {
  job: JobView;
  helpers: readonly JobHelper[];
  moving: boolean;
  onOpen(): void;
}) {
  const t = useT();
  const words = useStepWords();
  const step = nowReading(job, words);
  const busy = step.stepping ? 0 : helpers.filter((helper) => atWork(helper.view)).length;
  const ended = helpers.filter((helper) => helper.view.state === 'done').length;
  const name = busy > 0 ? PROTOCOL.delegate : step.name;
  const head = busy > 0 ? t('agent.stage_helpers_busy', { n: busy }) : step.head ?? t('agent.stage_reading_order');
  const sub = busy > 0 ? (ended > 0 ? t('agent.stage_helpers_done', { n: ended }) : '') : step.sub;
  const live = moving && (step.stepping || busy > 0);
  // Every new step in hand plays its glyph at least once, however quickly it ended.
  const kick = useKick(`${name} ${head}`) && moving;
  // A job held before its first step has nothing in hand to name.
  if (name === null && !moving) return null;
  return (
    <NowCell
      glyph={name === null ? <AnimatedGlyph id="thinking" size={NOW_GLYPH} active={moving} /> : <StepGlyph name={name} size={NOW_GLYPH} active={live || kick} />}
      head={head} sub={sub} live={live} working={moving} thought={nowTape(job)}
      openLabel={t('agent.stage_view_process')} onOpen={onOpen}
    />
  );
}

export function Stage({ job, phase, turn, now, picture, inRegion = false, asking = false, helpers, pastJobs, onOpenProcess, onOpenHelper }: StageProps) {
  const t = useT();
  const words = useStepWords();
  const { form, moving, unreached, stopNote, lapsed, partly, closing, hasProcess } = stageReading(job, phase);
  const order = (
    <OrderLine
      order={orderWords(job, t)} inRegion={inRegion}
      {...(job.pictures ? { pictures: job.pictures } : {})} {...(job.picturesUnsent ? { unsent: job.picturesUnsent } : {})}
      {...(job.picturesGiven ? { given: job.picturesGiven } : {})}
    />
  );
  const column = { display: 'flex', flexDirection: 'column', gap: PANEL_GAP } as const;
  const proposed = planAsked(job)?.stages;
  const door = hasProcess ? { onOpen: onOpenProcess } : {};

  if (form === 'plan' && proposed) {
    return (
      <div data-testid="stage" data-form={form} style={column}>
        {order}
        {picture}
        <PlanStages stages={proposed} heading={t('agent.stage_plan_proposed', { n: proposed.length })} />
      </div>
    );
  }

  if (form === 'answer') {
    const reads = readCount(job);
    const worked = fmtClock(timeWorked(job, now) / 1000);
    const note = words.join([reads > 0 ? t('agent.answer_reads', { n: reads }) : '', worked !== null ? t('agent.stage_worked', { t: worked }) : '']);
    return (
      <div data-testid="stage" data-form={form} style={column}>
        {order}
        {closing !== '' && isAnswerJob(job) && job.kind !== 'quiet'
          ? <ModelProse testId="stage-answer" text={closing} style={{ ...text.body, color: INK }} />
          : <div data-testid="stage-silent" style={text.body}>{t('agent.answer_silent')}</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 30 }}>
          <span data-testid="stage-answer-note" style={{ ...text.note, ...FIGURES, flex: 1, minWidth: 0 }}>{note}</span>
          <StepsLine {...door} />
        </div>
        {pastJobs}
      </div>
    );
  }

  const notes = (
    <>
      {stopNote ? <div data-testid="stage-stop-cause" style={text.body}>{t(stopNote)}</div> : null}
      {lapsed ? <div data-testid="stage-lapsed" style={text.body}>{t('agent.stage_question_lapsed')}</div> : null}
      {unreached && job.plan ? <PlanStages testId="stage-unreached" stages={job.plan.stages} unreachedFrom={job.plan.doneCount} /> : null}
    </>
  );

  if (form !== 'work') {
    const worked = fmtClock(timeWorked(job, now) / 1000);
    const figures: Figure[] = [
      { key: 'changes', value: editCount(job), label: t('agent.figure_changes') },
      { key: 'steps', value: job.ops.length, label: t('agent.figure_steps') },
      ...(worked !== null ? [{ key: 'time', value: worked, label: t('agent.figure_time') }] : []),
      ...(helpers.length > 0 ? [{ key: 'helpers', value: helpers.length, label: t('agent.figure_helpers') }] : []),
    ];
    const shown = (
      <>
        {order}
        {picture}
        <Figures figures={figures} />
        {/* The figure cells state the step count, so the line states what the steps changed. */}
        <div style={STEPS}>
          <StepsLine caption={words.join(changesCaption(job, t))} {...door} />
          {/* A job rewound to one of its steps shows which steps were taken back. */}
          {partly ? <StepTokens job={job} /> : null}
        </div>
        {form === 'rewound' ? <div data-testid="stage-rewound" style={{ ...text.body, color: INK }}>{t('agent.stage_rewound')}</div>
          : closing !== '' ? <Fold testId="stage-closing" words={closing} restLines={CLOSING_LINES} ink={INK} more={t('agent.says_more')} less={t('agent.says_less')} /> : null}
        {notes}
      </>
    );
    return (
      <div data-testid="stage" data-form={form} style={column}>
        {/* With a picture of its place, the job's own account is what the window holds in view: closing words opened in full run on below it. */}
        {picture ? <div data-keeps-view="" style={column}>{shown}</div> : shown}
        {pastJobs}
      </div>
    );
  }

  if (asking) return <div data-testid="stage" data-form={form} style={column}>{order}</div>;

  return (
    <div data-testid="stage" data-form={form} data-moving={moving} style={column}>
      {order}
      <Progress plan={job.plan} held={!moving} />
      {picture}
      <Now job={job} helpers={helpers} moving={moving} onOpen={onOpenProcess} />
      {notes}
      <Helpers helpers={helpers} onOpen={onOpenHelper} />
      <div style={STEPS}>
        <StepsLine caption={stepsLine(job, turn, t, words.join)} {...door} />
        <StepTokens job={job} moving={moving} />
      </div>
      {job.outcome !== undefined ? pastJobs : null}
    </div>
  );
}
