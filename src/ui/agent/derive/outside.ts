/* The words for an agent outside the app: its own name, which is text from outside, and the jobs it works. */
import type { JobView, LinkState } from '../../../agent/panel';
import type { I18nKey, Translate } from '../../../i18n/keys';

/** The pairing step stands: a code is awaited, a connection is being made, or the last attempt failed. */
export function pairing(link: LinkState | undefined): link is Extract<LinkState, { phase: 'waiting' | 'connecting' | 'failed' }> {
  return link?.phase === 'waiting' || link?.phase === 'connecting' || link?.phase === 'failed';
}

/** The name the connected agent gave itself, empty where it gave none; undefined where none is connected. */
export function connectedAgent(link: LinkState | undefined): string | undefined {
  return link?.phase === 'connected' ? link.agent : undefined;
}

/** The agent's own name in the locale's quotation marks, which mark it as text from outside. */
export function quotedAgent(t: Translate, name: string): string {
  return t('agent.dc_quoted', { text: name });
}

/** What stands where a job's order would: the user typed the order of a job by an agent outside the app elsewhere. */
export function orderWords(job: Pick<JobView, 'orderText' | 'outside'>, t: Translate): string {
  if (job.outside === undefined) return job.orderText;
  return job.outside === '' ? t('agent.outside_order_unnamed') : t('agent.outside_order', { name: quotedAgent(t, job.outside) });
}

/** The idle body's title while an agent outside the app is connected: orders are given in that agent's own host. */
export function outsideWelcome(t: Translate, name: string): string {
  return name === '' ? t('agent.welcome_outside_unnamed') : t('agent.welcome_outside', { name: quotedAgent(t, name) });
}

/** The title of the cell that stands while the job waits for the agent's next call. */
export function outsideWaitTitle(t: Translate, name: string): string {
  return name === '' ? t('agent.outside_wait_title_unnamed') : t('agent.outside_wait_title', { name: quotedAgent(t, name) });
}

/** What each failure of a pairing says: the head's fact and the sentence under the field. */
export const PAIR_FAILURE = {
  absent: { fact: 'agent.status_pair_absent', note: 'agent.setup_pair_absent' },
  'wrong-code': { fact: 'agent.status_pair_wrong', note: 'agent.setup_pair_wrong' },
  blocked: { fact: 'agent.status_pair_blocked', note: 'agent.setup_pair_blocked' },
  mismatch: { fact: 'agent.status_pair_mismatch', note: 'agent.setup_pair_mismatch' },
} as const satisfies Record<Extract<LinkState, { phase: 'failed' }>['why'], { fact: I18nKey; note: I18nKey }>;
