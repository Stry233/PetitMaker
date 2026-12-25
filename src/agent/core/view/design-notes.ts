/** The design notes a session's record makes of a map, with no request to a model: for each job that
 *  built something on that map and still stands, the order as the user typed it and the words the
 *  assistant closed the job with, newest first, inside the notes' bound. */
import { clampDesignNotes, type DesignNotes } from '../../../core/model/design-notes';
import { settledAs } from './job-readings';
import type { PanelView } from './view-types';

/** Which of a session's jobs were given on the map a tab holds: the planet the map stands on, and the seq its
 *  orders begin at in the session's log (`SessionLog.since`), since a session goes on when the tab takes another map. */
interface OnMap { mapId: string | undefined; since: number }

/** The notes of `view`'s jobs given on the map `on` tells; undefined where no such job closed with words.
 *  A job a caller outside the app worked has no order the user typed, and a job taken back built nothing that stands. */
export function designNotesOf(view: Pick<PanelView, 'jobs'>, on: OnMap): DesignNotes | undefined {
  if (on.mapId === undefined) return undefined;
  const jobs = view.jobs
    .filter((job) => job.orderSeq >= on.since && job.mapId === on.mapId && job.outside === undefined
      && settledAs(job) === 'built' && (job.summary ?? '').trim() !== '')
    .map((job) => ({ order: job.orderText, summary: job.summary ?? '' }))
    .reverse();
  return clampDesignNotes({ jobs });
}
