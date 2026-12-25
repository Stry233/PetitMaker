/* The past jobs as their list groups them, and how each one ended in a word. */
import { rewindBlock, settledAs, type JobView } from '../../../agent/panel';
import type { I18nKey } from '../../../i18n/keys';
import { DAY_KEY, dayOf, type Day } from './days';

/** A group of the list: a day of this map's jobs, the jobs a map file brought, the jobs of another map, or those that record none. */
export type PastGroupId = Day | 'from-file' | 'other-map' | 'unknown-map';

interface PastGroup { id: PastGroupId; label: I18nKey; jobs: JobView[] }

const GROUP_LABEL: Record<PastGroupId, I18nKey> = {
  ...DAY_KEY,
  'from-file': 'agent.history_from_file',
  'other-map': 'agent.history_other_map',
  'unknown-map': 'agent.history_unknown_map',
};

const ORDER: readonly PastGroupId[] = ['today', 'yesterday', 'earlier', 'from-file', 'other-map', 'unknown-map'];

/** `jobs` (oldest first) as the list's groups, newest first in each; an empty group is left out. */
export function pastGroups(jobs: readonly JobView[], now: number, otherMap?: ReadonlySet<number>, unknownMap?: ReadonlySet<number>): PastGroup[] {
  const groups = new Map<PastGroupId, JobView[]>();
  for (const job of jobs.slice().reverse()) {
    const id = rewindBlock(job, otherMap, unknownMap) ?? dayOf(job.orderAt, now);
    groups.set(id, [...(groups.get(id) ?? []), job]);
  }
  return ORDER.flatMap((id) => (groups.has(id) ? [{ id, label: GROUP_LABEL[id], jobs: groups.get(id)! }] : []));
}

/** How a past job ended. */
export type Ending = 'built' | 'answered' | 'quiet' | 'rewound' | 'stopped' | 'capped' | 'failed';

export function endingOf(job: JobView): Ending {
  switch (settledAs(job)) {
    case 'rewound': return 'rewound';
    case 'quiet': return 'quiet';
    case 'answer': return 'answered';
    case 'built': return 'built';
    default: return job.outcome === 'capped' ? 'capped' : job.outcome === 'incident' ? 'failed' : 'stopped';
  }
}

/** An ending in a word. */
export const ENDED_KEY: Record<Ending, I18nKey> = {
  built: 'agent.history_built',
  answered: 'agent.history_answered',
  quiet: 'agent.history_ended',
  rewound: 'agent.history_rewound',
  stopped: 'agent.history_stopped',
  capped: 'agent.history_capped',
  failed: 'agent.history_failed',
};
