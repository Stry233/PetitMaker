import { useState } from 'react';
import { noticeOffer, type JobStopCause, type JobView, type RepairAct, type TroubleClass } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { actLabel, troubleSentence, troubleTitle } from '../derive/repair';
import { ACTION_ICON, ActionCell, type CellAction } from '../parts/ActionCell';
import { Icon, type IconId } from '../parts/sprite';

/** The mark a request's leading answer wears, for the answers that have one. */
const ACT_ICON: Partial<Record<RepairAct, IconId>> = { continue: 'pw-resume', 'fix-key': 'pw-key', 'sign-in': 'pw-plug' };

/** A job held where it stopped or at its turn allowance: continue it, rewind it, or end it there.
 *  A mount that cannot continue a job offers no Continue. */
export function HeldRequest({ job, by, rewind, onResume, onEnd }: {
  job: JobView;
  /** What stopped the job, where the user did not. */
  by?: JobStopCause;
  rewind: CellAction | null;
  onResume?(): void;
  onEnd(): void;
}) {
  const t = useT();
  // One press continues the job; a second before the session answers would file a note.
  const [sent, setSent] = useState(false);
  const plan = job.plan;
  const end: CellAction = { label: t('agent.request_end_job'), testId: 'request-end', act: onEnd };
  return (
    <ActionCell
      testId="request-held"
      title={t(by === 'key-removed' ? 'agent.error_key_cleared' : by === 'map-taken' ? 'agent.stopped_map_taken' : 'agent.request_stopped')}
      detail={plan && plan.doneCount > 0 ? t('agent.request_stages_done', { n: plan.doneCount, m: plan.stages.length }) : t('agent.request_changes_kept')}
      {...(onResume ? { primary: { label: t('agent.action_resume'), icon: <Icon id="pw-resume" size={ACTION_ICON} />, testId: 'request-resume', busy: sent, act: () => { if (!sent) { setSent(true); onResume(); } } } } : {})}
      {...(rewind ? { secondary: rewind, tertiary: end } : { secondary: end })}
    />
  );
}

/**
 * A job standing on an error: the class's short name over its sentence, its first repair as the
 * primary, then the rewind and the class's other answer. An error since fixed leads with
 * Continue; a class that offers no repair has no primary.
 */
export function ErrorRequest({ notice, job, rewind, onRepair }: {
  /** The notice the incident reads under: its class, a sign-in that expired, or fixed. */
  notice: TroubleClass;
  job?: JobView;
  rewind: CellAction | null;
  onRepair(act: RepairAct): void;
}) {
  const t = useT();
  const offer = noticeOffer(notice);
  const fixed = notice === 'fixed';
  const sentence = troubleSentence(notice, job?.failedOn?.model, job?.errorSaid);
  const name = troubleTitle(notice);
  const words = t(sentence.key, sentence.params);
  const action = (act: RepairAct): CellAction => ({ label: t(actLabel(act, notice)), testId: `request-${act}`, act: () => onRepair(act) });
  const [first, other] = offer.actions;
  const way = other ? action(other) : undefined;
  const mark = first ? ACT_ICON[first] : undefined;
  return (
    <ActionCell
      testId="request-error"
      tone={fixed ? 'inset' : 'danger'}
      {...(name ? { title: t(name), detail: words } : { title: words })}
      {...(first ? { primary: { ...action(first), ...(mark ? { icon: <Icon id={mark} size={ACTION_ICON} /> } : {}) } } : {})}
      {...(rewind ? { secondary: rewind, ...(way ? { tertiary: way } : {}) } : way ? { secondary: way } : {})}
    />
  );
}
