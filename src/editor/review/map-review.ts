// One check of the live map's pictures by the map review. `map-session.ts` keeps the result per
// map revision and runs at most one check at a time, and reaches this module only through
// `edition-review.ts:liveMapCheck`, since an edition without the check must not load its worker.
import { reviewMap, type MapRaster, type MapReview } from '../../pipelines/moderation';
import { throwIfAborted } from '../../platform/async/abort';
import { captureReviewViews } from './map-capture';
import { useEditorStore } from '../../state/store';

export type { MapReview };

/** What a check that could not run reports. */
const MAP_REVIEW_UNAVAILABLE: MapReview = { status: 'unavailable' };

/** What was checked: the map and the caller's key for the pictures it showed (its revision, notes
 *  and illustration). */
interface MapReviewSubject { map: object; key: string }

/** How many verdicts the page keeps, all of one map: one for each set of pictures a window checks at
 *  once (the picture with its illustration, the map file and the link) and a few more. */
const KEPT = 8;

/** The verdicts checks reached, the latest first, each for the subject it was reached on. */
let kept: { subject: MapReviewSubject; verdict: MapReview }[] = [];

const sameSubject = (a: MapReviewSubject, b: MapReviewSubject): boolean => a.map === b.map && a.key === b.key;

/** The verdict a check reached on exactly this subject, so a window opened again on a map that has
 *  not changed shows it without capturing and checking the same pictures again. */
export function knownMapReview(subject: MapReviewSubject): MapReview | null {
  return kept.find((entry) => sameSubject(entry.subject, subject))?.verdict ?? null;
}

/** Drops the kept verdicts, so the next check runs afresh. */
export function forgetMapReview(): void {
  kept = [];
}

/** The checks on their way, each with how many callers wait on it: a caller asking for the same
 *  pictures joins one, and it stops only when every caller let go. */
const running: { subject: MapReviewSubject; controller: AbortController; waiting: number; verdict: Promise<MapReview> }[] = [];

/** The map review's verdict on the live map, with its notes and the selected illustration when
 *  asked. A check that fails reads as unavailable and is not kept; an aborted one throws. With a
 *  `subject`, a check of the same pictures on its way is joined, page-wide. */
export async function reviewLiveMap(
  views: { illustration: boolean; annotations: boolean }, signal: AbortSignal, subject?: MapReviewSubject,
): Promise<MapReview> {
  if (!subject) return checkLiveMap(views, signal);
  throwIfAborted(signal);
  let run = running.find((entry) => sameSubject(entry.subject, subject));
  if (!run) {
    const controller = new AbortController();
    const started = {
      subject, controller, waiting: 0,
      verdict: checkLiveMap(views, controller.signal).then((verdict) => {
        // Only the open map's verdicts and this one stay: a map that is no longer open is not checked again.
        const open = useEditorStore.getState().gridState;
        const stays = (entry: { subject: MapReviewSubject }): boolean =>
          !sameSubject(entry.subject, subject) && (entry.subject.map === open || entry.subject.map === subject.map);
        if (verdict.status !== 'unavailable') kept = [{ subject, verdict }, ...kept.filter(stays)].slice(0, KEPT);
        return verdict;
      }),
    };
    running.push(started);
    const done = (): void => { const at = running.indexOf(started); if (at >= 0) running.splice(at, 1); };
    void started.verdict.then(done, done);
    run = started;
  }
  const joined = run;
  joined.waiting += 1;
  let waiting = true;
  // Let go at the abort itself, so the last caller's stop reaches the check in the same turn.
  const letGo = (): void => {
    if (!waiting) return;
    waiting = false;
    joined.waiting -= 1;
    if (joined.waiting > 0) return;
    const at = running.indexOf(joined);
    if (at >= 0) running.splice(at, 1);
    joined.controller.abort();
  };
  let stop = (): void => {};
  try {
    return await Promise.race([joined.verdict, new Promise<never>((_resolve, reject) => {
      stop = () => { letGo(); reject(signal.reason instanceof Error ? signal.reason : new DOMException('The map check was stopped', 'AbortError')); };
      signal.addEventListener('abort', stop, { once: true });
    })]);
  } finally {
    signal.removeEventListener('abort', stop);
    if (waiting) { waiting = false; joined.waiting -= 1; }
  }
}

/** One check of the live map's pictures. */
async function checkLiveMap(views: { illustration: boolean; annotations: boolean }, signal: AbortSignal): Promise<MapReview> {
  try {
    const rasters = await captureReviewViews(views.illustration, views.annotations);
    const verdict = await reviewMap(rasters, signal);
    throwIfAborted(signal);
    return verdict;
  } catch (error) {
    if (signal.aborted) throw error;
    return MAP_REVIEW_UNAVAILABLE;
  }
}

/** The map review's verdict on pictures other than the live map's, such as blueprints' top views,
 *  read as `map-capture.ts:reviewRaster` reads a picture. A check that fails reads as unavailable; an
 *  aborted one throws. */
export async function reviewPictures(rasters: MapRaster[], signal: AbortSignal): Promise<MapReview> {
  try {
    const verdict = await reviewMap(rasters, signal);
    throwIfAborted(signal);
    return verdict;
  } catch (error) {
    if (signal.aborted) throw error;
    return MAP_REVIEW_UNAVAILABLE;
  }
}
