import { useMemo, type CSSProperties } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { staggerDelay } from '../../design/motion';
import { cursors, font, radii } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { ACTIVE, DANGER_INK, DANGER_SURFACE, INK, INSET, MUTED } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { Pill } from '../../primitives/controls/Pill';
import { runParts, stepRuns, type RunPart, type StepRun, type StepSource } from '../derive/steps';
import { recede } from '../panel-skin';
import { POP } from './pop';
import { StepGlyph, useKick } from '../glyphs/StepGlyph';
import { useStepWords } from '../parts/step-words';
import { FIGURES, ONE_LINE, text } from '../parts/text';
import { useTip } from '../parts/tip';
import { useGoThere, useLookHere } from '../site/marks';

/** A token's height, in px. */
const TOKEN = 28;

/** One run of the same step. The pointer resting on it names it, shows the picture the model saw
 *  where it has one, and marks its place on the map; a press takes the map to that place, and a run
 *  without a place is not a control. */
function Token({ run, part, after, newest, moving }: {
  run: StepRun;
  /** The token of the run this is (`runParts`). */
  part: RunPart;
  /** Seconds this token lands behind the first of its run. */
  after: number;
  newest: boolean;
  /** The job proceeds, so a step at work plays. */
  moving: boolean;
}) {
  const t = useT();
  const look = useLookHere();
  const go = useGoThere();
  const words = useStepWords();
  const { box } = run;
  // The newest step plays its glyph once as it lands, and again each time the same step repeats.
  const kick = useKick(`${run.ops.length}`, newest && moving, after);
  const whole = part.key === run.key;
  const label = words.join([
    whole ? words.name(run) : words.verb(part.name), whole ? words.came(run) : '', run.taken ? t('agent.step_rewound') : '',
    run.image !== undefined ? t('agent.op_view_alt') : box ? t('agent.site_show') : '',
  ]);
  const tip = useTip(label, (shown) => look(shown ? box ?? null : null), run.image);
  const failed = run.standing === 'failed';
  const many = part.calls > 1;
  const quiet = run.taken || run.standing === 'unmade' || (run.ops[0]?.isRead === true && run.standing === 'ok');
  const fill = failed ? DANGER_SURFACE : run.standing === 'run' ? ACTIVE : INSET;
  const face: CSSProperties = {
    height: TOKEN, minWidth: TOKEN, boxSizing: 'border-box', border: 'none', borderRadius: radii.pill, padding: many ? '0 9px 0 7px' : 0,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4,
    color: failed ? DANGER_INK : INK, opacity: quiet ? recede.apart : 1,
  };
  const marks = { 'data-testid': 'stage-token', 'data-standing': run.standing, 'data-taken': run.taken, 'aria-label': label };
  const inner = (
    <>
      <StepGlyph name={part.name} size={14} active={(run.standing === 'run' && moving) || kick} />
      {many ? <span style={{ ...roleFont('small'), fontFamily: font.family, ...FIGURES }}>{part.calls}</span> : null}
      {tip.bubble}
    </>
  );
  return box ? (
    <ActionButton
      ref={tip.seat} {...tip.bind} {...marks} interaction="tile"
      onClick={() => { look(null); go(box); }}
      fill={fill} hoverFill={failed ? DANGER_SURFACE : ACTIVE} style={{ ...face, cursor: cursors.clickable }}
    >
      {inner}
    </ActionButton>
  ) : <span ref={tip.seat} {...tip.bind} {...marks} role="img" style={{ ...face, background: fill }}>{inner}</span>;
}

/** A line of note text with one quiet control at its end. */
const FACT_LINE: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 30 };

/** The steps in a line of figures, and beside it the way into the whole process. Either may be absent. */
export function StepsLine({ caption = '', onOpen }: {
  caption?: string;
  /** Opens the process; absent where the job has none to open. */
  onOpen?(): void;
}) {
  const t = useT();
  return (
    <div data-testid="stage-strip" style={FACT_LINE}>
      {caption !== '' ? <span data-testid="stage-strip-caption" title={caption} style={{ ...text.note, ...ONE_LINE, ...FIGURES, flex: 1, minWidth: 0 }}>{caption}</span> : null}
      {onOpen ? <Pill variant="quiet" on="plate" data-testid="stage-open-process" onClick={onOpen} style={{ flex: 'none', marginLeft: 'auto' }}>{t('agent.stage_view_process')}</Pill> : null}
    </div>
  );
}

/** One token per run of like steps, under the number of the plan stage each run opens. */
export function StepTokens({ job, moving = false }: {
  job: StepSource;
  /** The job proceeds, so a step at work plays. */
  moving?: boolean;
}) {
  const runs = useMemo(() => stepRuns(job), [job]);
  const reduced = useReducedMotionConfig() === true;
  if (runs.length === 0) return null;
  let stage: number | undefined;
  return (
    <div data-testid="stage-tokens" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {/* Steps already in the row when it opens stand still; each one that comes after lands with a pop. */}
      <AnimatePresence initial={false}>
        {runs.flatMap((run, n) => {
          const lead = run.stage !== undefined && run.stage !== stage;
          stage = run.stage ?? stage;
          // What one step did in several calls lands one token after another.
          return runParts(run).map((part, nth) => {
            const after = reduced ? 0 : staggerDelay('panel.step.pop', nth);
            return (
              <motion.span key={part.key} {...POP} transition={{ ...POP.transition, delay: after }} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {lead && nth === 0 ? <span aria-hidden style={{ ...roleFont('small'), fontFamily: font.family, color: MUTED, width: 16, textAlign: 'center' }}>{(run.stage ?? 0) + 1}</span> : null}
                <Token run={run} part={part} after={after} newest={n === runs.length - 1} moving={moving} />
              </motion.span>
            );
          });
        })}
      </AnimatePresence>
    </div>
  );
}
