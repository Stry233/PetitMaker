import type { JobView } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { INK, PLATE_INK } from '../../design/tokens';
import { TapeBar } from '../parts/TapeBar';
import { FIGURES, ONE_LINE, text } from '../parts/text';

/** A plan with nothing done still shows this much tape. */
const TAPE_FLOOR = 0.06;

/** The job's one progress bar: the construction tape, measured against the plan where there is one. */
export function Progress({ plan, held }: { plan: JobView['plan']; held: boolean }) {
  const t = useT();
  const at = plan ? Math.min(plan.stages.length - 1, plan.currentIndex) : 0;
  const stage = plan?.stages[at];
  return (
    <div data-testid="stage-progress" data-held={held}>
      <TapeBar mode={plan ? { fraction: Math.max(TAPE_FLOOR, plan.doneCount / plan.stages.length) } : 'indeterminate'} held={held} />
      {plan && stage ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginTop: 8 }}>
          <span style={{ ...text.note, color: INK, flex: 'none', ...FIGURES }}>{t('agent.stage_at', { n: at + 1, m: plan.stages.length })}</span>
          <span title={stage.label} style={{ ...text.note, color: PLATE_INK, flex: 1, minWidth: 0, ...ONE_LINE }}>{stage.label}</span>
        </div>
      ) : null}
    </div>
  );
}
