import { useState, type CSSProperties } from 'react';
import type { JobView } from '../../../agent/panel';
import { useLocale, useT } from '../../../i18n/context';
import { shortDate, shortTime } from '../../../i18n/locale-info';
import { MUTED } from '../../design/tokens';
import { FloatMenu, type FloatMenuItem } from '../../primitives/FloatMenu';
import { ENDED_KEY, endingOf, pastGroups, type Ending, type PastGroupId } from '../derive/past-jobs';
import { recede } from '../panel-skin';
import { Icon, type IconId } from '../parts/sprite';
import { FIGURES, text } from '../parts/text';

/** Whether a group's jobs were made on the open map. */
const ELSEWHERE: ReadonlySet<PastGroupId> = new Set<PastGroupId>(['other-map', 'unknown-map']);

/** The mark of how a job ended, before its order. */
const ENDED_ICON: Record<Ending, IconId> = {
  built: 'pw-check',
  answered: 'pw-reply-bubble',
  quiet: 'pw-check',
  rewound: 'pw-undo-arrow',
  stopped: 'pw-stop',
  capped: 'pw-stop',
  failed: 'pw-cross',
};

/** The widest an order stands in its row before it is cut, in css px. */
const ORDER_MAX = 250;

const ORDER: CSSProperties = { display: 'block', maxWidth: ORDER_MAX, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/** The past jobs, in the house dropdown: each row says how the job ended, the order and when it was
 *  given, and a pick shows that job in the window. While a job runs the list stays shut and says why. */
export function PastJobs({ jobs, now, busy = false, initialOpen = false, otherMap, unknownMap, onOpen }: {
  /** Settled jobs, oldest first. */
  jobs: readonly JobView[];
  now: number;
  busy?: boolean;
  /** The list stands open from the start, for a picture of it. */
  initialOpen?: boolean;
  otherMap?: ReadonlySet<number>;
  unknownMap?: ReadonlySet<number>;
  onOpen(job: JobView): void;
}) {
  const t = useT();
  const locale = useLocale();
  const [asked, setAsked] = useState(initialOpen);
  const open = asked && !busy;
  if (jobs.length === 0) return null;
  const items: FloatMenuItem[] = !open ? [] : pastGroups(jobs, now, otherMap, unknownMap).flatMap((group) => {
    const apart = ELSEWHERE.has(group.id) ? { opacity: recede.apart } : null;
    const recent = group.id === 'today' || group.id === 'yesterday';
    return group.jobs.map((job, i): FloatMenuItem => {
      const ended = t(ENDED_KEY[endingOf(job)]);
      return {
        id: String(job.orderSeq),
        ...(i === 0 ? { heading: t(group.label) } : {}),
        attrs: { 'data-testid': 'past-job', 'data-order-seq': String(job.orderSeq), 'data-group': group.id },
        icon: <span role="img" aria-label={ended} title={ended} style={{ display: 'inline-flex', flex: 'none', ...apart }}><Icon id={ENDED_ICON[endingOf(job)]} size={14} /></span>,
        label: (
          <span title={job.orderText} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, ...apart }}>
            {job.pictures?.length ? <span data-testid="past-job-pictures" style={{ display: 'inline-flex', flex: 'none' }}><Icon id="pw-snapshot" size={13} /></span> : null}
            <span style={ORDER}>{job.orderText}</span>
          </span>
        ),
        text: job.orderText,
        sub: <span style={{ whiteSpace: 'nowrap', ...FIGURES, ...apart }}>{recent ? shortTime(locale, job.orderAt) : shortDate(locale, job.orderAt)}</span>,
      };
    });
  });
  return (
    <div data-testid="past-jobs" data-open={open} style={{ flex: 'none' }}>
      <FloatMenu
        data-testid="past-jobs-toggle" aria-label={t('agent.history_past_jobs')}
        open={open} onOpen={() => setAsked(true)} onClose={() => setAsked(false)}
        {...(busy ? { unavailable: t('agent.rollback_busy') } : {})}
        items={items}
        onPick={(id) => { const job = jobs.find((j) => String(j.orderSeq) === id); if (job) onOpen(job); }}
        row={(
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: MUTED, display: 'inline-flex' }}><Icon id="pw-history" size={15} /></span>
            {t('agent.history_past_jobs')}
            <span data-testid="past-jobs-count" style={{ ...text.note, ...FIGURES }}>{t('agent.history_count', { n: jobs.length })}</span>
          </span>
        )}
      />
    </div>
  );
}
