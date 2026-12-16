import { CALLER_QUIET_MS, type ErrorClass, type JobView, noticeOffer, type PanelView, type RepairAct, type TroubleClass } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import { outsideWaitTitle } from '../derive/outside';
import { actLabel, noticeConsequence, troubleSentence } from '../derive/repair';
import { ACTION_ICON, ActionCell, type CellAction } from '../parts/ActionCell';
import { Icon } from '../parts/sprite';

/** Why the job waits, for the classes that say more than a failed request. */
const WAIT: Partial<Record<ErrorClass, I18nKey>> = {
  network: 'agent.status_retry_offline',
  'rate-limit': 'agent.request_wait_busy',
  overloaded: 'agent.request_wait_busy',
};

/** The wait before the next attempt: why the job waits and what ends the wait, and the way to end
 *  it now where the mount has one. The head counts it down. */
export function RetryRequest({ retry, onRetryNow }: {
  retry: NonNullable<PanelView['retry']>;
  onRetryNow?(): void;
}) {
  const t = useT();
  return (
    <ActionCell
      testId="request-retry"
      title={t(WAIT[retry.cls] ?? 'agent.request_wait_failed')}
      detail={t(retry.cls === 'network' ? 'agent.request_wait_connection' : 'agent.request_wait_retry')}
      {...(onRetryNow ? { primary: { label: t('agent.action_retry_now'), icon: <Icon id="pw-retry-clock" size={ACTION_ICON} />, testId: 'request-retry-now', act: onRetryNow } } : {})}
    />
  );
}

/** A storage notice: what happened to the saved session, and its answers. */
export function NoticeRequest({ cls, onAction }: {
  cls: TroubleClass;
  onAction(act: RepairAct): void;
}) {
  const t = useT();
  const action = (act: RepairAct): CellAction => ({ label: t(actLabel(act, cls)), testId: `request-${act}`, act: () => onAction(act) });
  const [first, other] = noticeOffer(cls).actions;
  const consequence = noticeConsequence(cls);
  if (first === undefined) return null;
  return (
    <ActionCell
      testId="request-notice"
      title={t(troubleSentence(cls).key)}
      {...(consequence ? { detail: t(consequence) } : {})}
      primary={action(first)}
      {...(other ? { secondary: action(other) } : {})}
    />
  );
}

/** The quiet a job by an agent outside the app ends itself after, in whole minutes. */
const QUIET_MINUTES = Math.round(CALLER_QUIET_MS / 60_000);

/** The wait for the next call of the agent outside the app that works the job: whose step is awaited, when the
 *  job ends by itself, and the way to end it now, after which it can be taken back. */
export function CallerWaitRequest({ job, onEnd }: {
  job: JobView;
  /** Ends the job where it stands. */
  onEnd(): void;
}) {
  const t = useT();
  return (
    <ActionCell
      testId="request-caller-wait"
      title={outsideWaitTitle(t, job.outside ?? '')}
      detail={t('agent.outside_wait_note', { n: QUIET_MINUTES })}
      secondary={{ label: t('agent.request_end_job'), testId: 'request-end-job', act: onEnd }}
    />
  );
}
