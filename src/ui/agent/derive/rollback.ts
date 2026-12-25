/*
 * How every assistant take-back control stands and what it asks before it acts. Whether it may run
 * and its cost are `agent/panel.ts:takeBackStanding`'s: `mine` counts entries above the recorded job
 * end when that depth is known, otherwise the question states only the total.
 */
import type { HelpPageId } from '../../../editor/help/page-schema';
import type { I18nKey, Translate } from '../../../i18n/keys';
import type { RollbackCost, TakeBackStanding } from '../../../agent/panel';

/** Whether a take-back has a control: ready, or held while a job runs; one refused for good has none. */
export function takeBackOffered(standing: TakeBackStanding): boolean {
  return standing.refused === undefined || standing.refused === 'busy';
}

/** Why a rewind that has something to take back is held, as the sentence that says what would let it run. */
const HELD: Record<Exclude<NonNullable<TakeBackStanding['refused']>, 'nothing'>, I18nKey> = {
  busy: 'agent.rollback_busy',
  'from-file': 'agent.rewind_from_file',
  'other-map': 'agent.rewind_other_map',
  'unknown-map': 'agent.rewind_unknown_map',
};

/** The sentence beside a rewind that is held; undefined where it may run or has nothing to take back. */
export function rewindHeld(standing: TakeBackStanding): I18nKey | undefined {
  return standing.refused === undefined || standing.refused === 'nothing' ? undefined : HELD[standing.refused];
}

/** The question a rewind asks before it acts: what the press costs, answered by the control's own label. */
interface RewindAsk { title: string; message?: string; actLabel: string; help: HelpPageId }

export function rewindAsk(t: Translate, standing: TakeBackStanding, label: string): RewindAsk {
  const copy = rewindConfirmCopy(t, standing.refused === undefined ? standing.cost : null);
  return { title: copy.confirmLabel, ...(copy.question !== copy.confirmLabel ? { message: copy.question } : {}), actLabel: label, help: 'agent-undo' };
}

/** Confirmation copy for a take-back. The visible pill and screen-reader label both state its size
 *  and separately identify later work when the record can prove there is any. */
export function rewindConfirmCopy(
  t: Translate,
  cost: RollbackCost | null,
): { question: string; confirmLabel: string } {
  if (cost === null) {
    const fallback = t('agent.rewind_to_start_q');
    return { question: fallback, confirmLabel: fallback };
  }
  if (cost.mine !== undefined && cost.mine > 0) {
    // `mine` never exceeds `steps` (`rollbackCost` measures both from the same depth), so the
    // exact-one wording `_single` that one step selects can say the one step is the user's.
    return {
      question: t('agent.rewind_cost_mine', { n: cost.steps, mine: t('agent.rewind_mine_part', { n: cost.mine }) }),
      confirmLabel: t('agent.rewind_q_mine', { n: cost.steps, mine: t('agent.rewind_mine_q_part', { n: cost.mine }) }),
    };
  }
  // With no later work to warn of, the count is the question and the line under it says how the
  // steps come back: a rewind runs as undo steps, which redo restores until the next edit.
  return { question: t('agent.rewind_redo_note'), confirmLabel: t('agent.rewind_q', { n: cost.steps }) };
}
