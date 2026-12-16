/*
 * The pictures the window shows of a job's place, wired to the live map: the working site while it is
 * out of the map's view, a finished job's place as built, and a past job's kept picture.
 */
import { useRef, type RefObject } from 'react';
import { AnimatePresence, useIsPresent } from 'framer-motion';
import { jobFocus, jobFootprint, type CellBox, type HelperView, type JobView, type SitePictures } from '../../../agent/panel';
import { useEditorStore } from '../../../state/store';
import type { CellFrame } from '../../../core/grid/capture-frame';
import { Disclosure } from '../../primitives/controls/Disclosure';
import { useSettledRevision } from '../../session/readings/use-map-derived';
import { useMapRevision } from '../../session/readings/use-map-revision';
import { useCellShot } from './map-shot';
import { runsOn, siteFrame, type CellPicture, type SiteHelper } from './site';
import { SitePicture } from './SitePicture';
import { useSiteAway } from './use-site-away';
import { SITE_PX } from './use-site-pictures';

/** How long the map stands still before the place is pictured again, in ms. */
const QUIET_MS = 400;

type Cover = RefObject<Element | null> | undefined;

/** The helpers of a job that have not ended, whose changes so far its place takes in. */
type Working = readonly HelperView[];

/** Whether `job`, with its helpers still at work, changed the map, so it has a place to show. */
export const hasSite = (job: JobView, working: Working = []): boolean => jobFootprint(job, working) !== undefined;

/** The place as the live map draws it, taken again a moment after each run of edits. With `follow`
 *  false the picture it has stands and none is taken: a capture is main-thread work of several frames. */
function useLiveShot(frame: CellFrame | null, follow = true): CellPicture | null {
  const grid = useEditorStore((s) => s.gridState);
  useMapRevision(frame !== null && follow);
  const version = useSettledRevision(grid, QUIET_MS);
  const asked = useRef({ frame, version });
  if (follow) asked.current = { frame, version };
  return useCellShot(grid, SITE_PX, asked.current.frame, { version: asked.current.version, hold: true, plain: true });
}

/** The frame of `job`'s place on the open map, or null where the job changed none. With `dense`, of
 *  the part where its work is dense (`jobFocus`): a settled job's picture; work under way shows it all. */
function useJobFrame(job: JobView, working: Working = [], dense = false): CellFrame | null {
  const template = useEditorStore((s) => s.gridState?.template);
  const box = dense ? jobFocus(job, working) : jobFootprint(job, working);
  return box && template ? siteFrame(box, template) : null;
}

/** What each of `job`'s calls changed. */
const changes = (job: JobView): CellBox[] => job.ops.flatMap((op) => (op.changed ? [op.changed] : []));

function LivePicture({ frame, helpers }: { frame: CellFrame; helpers: readonly SiteHelper[] }) {
  // A picture on its way out keeps what it shows, so no capture lands inside its glide.
  const picture = useLiveShot(frame, useIsPresent());
  return <SitePicture mode="live" frame={frame} picture={picture} helpers={helpers} />;
}

/** The place a running or waiting job has changed so far, standing only while that place is out of
 *  the map's view; it opens and closes with a glide, `gap` px clear of what follows it. */
export function LiveSite({ job, helpers, working, cover, gap = 0 }: {
  job: JobView; helpers: readonly SiteHelper[]; working: Working; cover?: Cover; gap?: number;
}) {
  const frame = useJobFrame(job, working);
  const away = useSiteAway(jobFootprint(job, working), cover);
  return (
    <AnimatePresence initial={false}>
      {away && frame ? (
        <Disclosure key="site" spaceAfter={gap}>
          <LivePicture frame={frame} helpers={helpers} />
        </Disclosure>
      ) : null}
    </AnimatePresence>
  );
}

/** A finished job's place as built. A hold shows the place before the job, where that picture was taken. */
export function ResultSite({ job, pictures }: { job: JobView; pictures: SitePictures }) {
  const frame = useJobFrame(job, [], true);
  const picture = useLiveShot(frame);
  if (!frame) return null;
  return <SitePicture mode="result" frame={frame} picture={picture} before={pictures.before(job)} runsOn={runsOn(changes(job), frame)} />;
}

/** A past job's place as the job left it, or with `rewound` the place its take-back restored;
 *  nothing where no picture is kept. */
export function PastSite({ job, rewound, pictures }: { job: JobView; rewound: boolean; pictures: SitePictures }) {
  const frame = pictures.frame(job);
  const before = pictures.before(job);
  const shown = rewound ? before : pictures.after(job);
  if (!frame || !shown) return null;
  return <SitePicture mode={rewound ? 'undone' : 'past'} frame={frame} picture={shown} before={rewound ? null : before} runsOn={runsOn(changes(job), frame)} />;
}
