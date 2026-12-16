/**
 * The first-use files the warm schedule fetches into the HTTP cache: what a surface would otherwise
 * download the first time it opens. Bytes only; each runtime is decoded by its own surface on use.
 *
 * Files under a stable public name (the logo) stay out: they revalidate on every use, so a prefetch
 * would cost a request every visit.
 */
import type { WarmTier } from '../../../platform/device/device-quality';
import { SUPPORTS_VIDEO_IMPORT } from '../../../platform/build/edition';
import { CONTENT_CHECK_WORKER_ENTRIES } from '../../../pipelines/moderation/map-facts';
import { VIDEO_WORKER_ENTRIES } from '../../../pipelines/planet-scan/facts';
import { NEURAL_WORKER_ENTRY } from '../../../pipelines/stylize/file-facts';
import { editionSurfaces } from '../handed-surfaces';
import { tourWarmFiles } from '../../chrome/tour/use-tour';
import { siteUrl, workerFiles } from './worker-files';

/**
 * The files a cold visit fetches with the schedule's counted items (inside the cold splash). The
 * content check's and the illustration's workers, runtimes and data wait for their window to open
 * (`window-files.ts`), and the illustration samples and the planet video guide's example load where
 * they show: tens of megabytes most visits never use, which the site pays for per byte served.
 */
export function warmFiles(tier: WarmTier): string[] {
  if (tier === 'none' || tier === 'minimal') return [];
  const workers = workerFiles();
  const counted = [
    ...Object.entries(workers)
      .filter(([entry]) => entry !== NEURAL_WORKER_ENTRY && !CONTENT_CHECK_WORKER_ENTRIES.includes(entry)
        && (SUPPORTS_VIDEO_IMPORT || !VIDEO_WORKER_ENTRIES.includes(entry)))
      .flatMap(([, files]) => files.chunks.map(siteUrl)),
    ...editionSurfaces().editionWarmFiles(),
    // The tour's opening card shows as the loading screen lifts; its clip loads in its own `<video>`.
    ...tourWarmFiles(),
  ];
  return [...new Set(counted)].filter((url) => !url.startsWith('data:'));
}
