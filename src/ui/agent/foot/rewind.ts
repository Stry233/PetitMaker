import { takeBackStanding, type JobView, type TakeBackFacts } from '../../../agent/panel';
import type { Translate } from '../../../i18n/keys';
import { rewindAsk, rewindHeld } from '../derive/rollback';
import type { CellAction } from '../parts/ActionCell';

/**
 * The action that rewinds the whole of `job`: it asks first with what the press costs, stands
 * unavailable with the reason while a job runs or the record is another map's, and is null where
 * nothing of the job is left on the map.
 */
export function rewindAction(t: Translate, job: JobView, facts: TakeBackFacts, onRewind: (job: JobView) => void): CellAction | null {
  const standing = takeBackStanding(job, 'whole', facts);
  if (standing.refused === 'nothing') return null;
  const label = t('agent.rewind_to_start');
  const action = { label, testId: 'request-rewind', act: () => onRewind(job) };
  const held = rewindHeld(standing);
  return held !== undefined ? { ...action, refused: t(held) } : { ...action, ask: rewindAsk(t, standing, label) };
}
