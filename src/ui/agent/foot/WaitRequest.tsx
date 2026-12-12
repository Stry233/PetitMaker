import { type ErrorClass, noticeOffer, type PanelView, type RepairAct, type TroubleClass } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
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
