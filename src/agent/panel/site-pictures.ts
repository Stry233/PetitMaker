/*
 * The pictures kept of each job's place while the page lives: the place as the job left it, taken as
 * it settles, and the place before the job, drawn then from the map's own history, which a mark taken
 * as the job starts leads back through. They are kept with the session's log and no longer, so a job
 * that came back from a reload has neither. The surface that shows them says what it holds through
 * `watch` and hands in how a picture is taken, since the picture's shape and size are its own.
 */
import type { GridState } from '../../core/model/types';
import { liveHistoryMark, liveMapAt } from '../../editor/editing/rewind';
import type { HistoryMark } from '../../editor/operations/undo-depth';
import type { CellFrame } from '../../view/map2d/capture/thumbnail';
import type { JobView, PanelView } from '../core/view/project-view';
import { jobFocus, jobFootprint, type CellBox } from '../tools/geometry';

/** How many jobs' pictures are kept, the newest first to stay. */
const KEPT_JOBS = 8;

/** A picture of the map and the cells it shows, so it can be laid on any frame of those cells. */
export interface CellPicture { src: string; cells: CellFrame }

/** How the surface that shows the pictures takes one. */
export interface PictureTaking {
  /** The cells a picture of `box` holds on a map of `template`'s size. */
  frame(box: CellBox, template: { width: number; height: number }): CellFrame;
  /** One picture of `frame`'s cells of `grid` as it stands at the call, `px` on its long side; null
   *  where no renderer draws it. */
  take(grid: GridState, px: number, frame: CellFrame): Promise<CellPicture | null>;
  /** The long side a kept picture is taken at, in px. */
  px: number;
}

export interface SitePictures {
  /** The place before `job`, drawn from the map's history as the job settled; null for a job this
   *  page did not see start. */
  before(job: JobView): CellPicture | null;
  /** The place as `job` left it, where it was taken as the job settled. */
  after(job: JobView): CellPicture | null;
  /** The cells `job`'s picture held as it settled, on the map it settled on. */
  frame(job: JobView): CellFrame | null;
  /** How many pictures have landed, so a reader keyed on this record reads again when one does. */
  landings: number;
}

interface SitePictureStore {
  /** What the surface holds now: `restored` holds for a session read back from storage, whose
   *  standing job was not started on this page. Marks the history as a job starts and takes the two
   *  pictures as it settles; saying the same again does nothing. */
  watch(view: PanelView, restored: boolean, grid: GridState | null): void;
  subscribe(tell: () => void): () => void;
  /** The kept pictures as they stand: the same object until one lands. */
  snapshot(): SitePictures;
}

/** What is kept of one job: where the map's history stood as it started, and once it settled its
 *  place and the cells of its pictures, with that place pictured before and after. */
interface Kept { mark?: HistoryMark; before?: CellPicture; after?: CellPicture; frame?: CellFrame; place?: CellBox }

const sameBox = (a: CellBox, b: CellBox | undefined): boolean =>
  b !== undefined && a.origin.x === b.origin.x && a.origin.y === b.origin.y && a.width === b.width && a.height === b.height;

interface Shelf { kept: Map<number, Kept>; landings: number; tellers: Set<() => void> }

/** Each session log's kept pictures, by order; gone with the log. */
const shelves = new WeakMap<object, Shelf>();

function shelfOf(log: object): Shelf {
  const shelf = shelves.get(log) ?? { kept: new Map<number, Kept>(), landings: 0, tellers: new Set<() => void>() };
  shelves.set(log, shelf);
  return shelf;
}

/** The kept pictures of the session whose log is `log`, taken as `taking` says. */
export function sitePictures(log: object, taking: PictureTaking): SitePictureStore {
  const shelf = shelfOf(log);
  const { kept } = shelf;
  const landed = (): void => {
    shelf.landings += 1;
    for (const tell of [...shelf.tellers]) tell();
  };

  const start = (running: JobView): void => {
    const entry: Kept = {};
    kept.set(running.orderSeq, entry);
    for (const seq of kept.keys()) {
      if (kept.size <= KEPT_JOBS) break;
      kept.delete(seq);
    }
    // Only a job that has changed nothing yet starts from the map its mark would lead back to.
    const mark = running.ops.some((op) => !op.isRead) ? null : liveHistoryMark();
    if (mark) entry.mark = mark;
  };

  // Both pictures are taken of one frame, the place as the job left it, so they show the same cells.
  const settle = (job: JobView, entry: Kept, grid: GridState): void => {
    const box = jobFootprint(job);
    // A job that changed no place keeps no pictures.
    if (!box) { kept.delete(job.orderSeq); return; }
    const frame = taking.frame(jobFocus(job) ?? box, grid.template);
    entry.frame = frame;
    entry.place = box;
    void taking.take(grid, taking.px, frame).then((after) => {
      if (!after || entry.frame !== frame) return;
      entry.after = after;
      landed();
    });
    const past = entry.mark ? liveMapAt(entry.mark) : null;
    if (!past) return;
    void taking.take(past, taking.px, frame).then((before) => {
      if (!before || entry.frame !== frame) return;
      entry.before = before;
      landed();
    });
  };

  /** Whether `job`'s pictures are still to take: it has settled with none, or it was continued or
   *  taken back in part since, so its place is another. A job taken back whole keeps what it has. */
  const owes = (job: JobView): boolean => {
    const entry = kept.get(job.orderSeq);
    if (!entry || job.outcome === undefined) return false;
    if (entry.frame === undefined) return true;
    const box = jobFootprint(job);
    return box !== undefined && !sameBox(box, entry.place);
  };

  let shown: SitePictures | undefined;
  return {
    watch(view, restored, grid) {
      if (!grid) return;
      const current = view.current;
      if (current !== undefined && current.outcome === undefined && !restored && !kept.has(current.orderSeq)) start(current);
      const settled = [...view.jobs, ...(current ? [current] : [])].find(owes);
      const entry = settled && kept.get(settled.orderSeq);
      if (settled && entry) settle(settled, entry, grid);
    },
    subscribe(tell) {
      shelf.tellers.add(tell);
      return () => { shelf.tellers.delete(tell); };
    },
    snapshot() {
      if (shown?.landings === shelf.landings) return shown;
      shown = {
        before: (job) => kept.get(job.orderSeq)?.before ?? null,
        after: (job) => kept.get(job.orderSeq)?.after ?? null,
        frame: (job) => kept.get(job.orderSeq)?.frame ?? null,
        landings: shelf.landings,
      };
      return shown;
    },
  };
}
