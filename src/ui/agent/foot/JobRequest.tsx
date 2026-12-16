import type { JobView } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { BackIcon } from '../../primitives/marks/line-glyphs';
import { orderWords } from '../derive/outside';
import { Glyph } from '../glyphs/Glyph';
import { ACTION_ROW } from '../parts/actions';
import { ACTION_ICON, ActionCell, CellQuietAction, type CellAction } from '../parts/ActionCell';

/**
 * What a settled job offers from the foot: the rewind of the newest one; for a past job open in the
 * body, a cell named by its order that ends on the way back, with its rewind and forgetting it as
 * the two ways out under that.
 */
export function JobRequest({ job, rewind, onBack, onForget }: {
  job: JobView;
  /** The job's rewind as it stands, absent where nothing of the job is left on the map. */
  rewind: CellAction | null;
  /** Leaves the past job; a job that is not a past one has no way back. */
  onBack?(): void;
  /** Forgets the past job: its record is cleared and the map keeps what was built. */
  onForget?(orderSeq: number): void;
}) {
  const t = useT();
  if (onBack === undefined) {
    const takeBack = rewind && { ...rewind, icon: <Glyph id="rewound" size={ACTION_ICON} /> };
    return (
      <div data-testid="request-job" role="group" aria-label={orderWords(job, t)} style={{ flex: 'none' }}>
        <div style={ACTION_ROW}>
          {takeBack && <CellQuietAction on="plate" action={takeBack} />}
        </div>
      </div>
    );
  }
  const back: CellAction = { label: t('agent.action_back'), icon: <BackIcon size={ACTION_ICON} />, testId: 'request-back', act: onBack };
  const forget: CellAction | undefined = onForget && {
    label: t('agent.history_clear_record'),
    testId: 'request-forget',
    ask: { title: t('agent.history_clear_record_q'), actLabel: t('agent.history_clear_record'), help: 'agent-trail' },
    act: () => onForget(job.orderSeq),
  };
  const ways = [rewind, forget].filter((way): way is CellAction => way != null);
  return (
    <ActionCell
      testId="request-job"
      title={orderWords(job, t)}
      primary={back}
      {...(ways[0] ? { secondary: ways[0] } : {})}
      {...(ways[1] ? { tertiary: ways[1] } : {})}
    />
  );
}
