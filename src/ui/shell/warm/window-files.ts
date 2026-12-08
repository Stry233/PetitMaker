/** The files a window's first run needs that the cold visit leaves out, fetched into the HTTP cache as
 *  the run comes near: the content check's as the share picture shows or a save first runs the check,
 *  the on-device illustration's as its window opens. */
import { warmTier, type WarmTier } from '../../../platform/device/device-quality';
import { prefetchIntoCache } from '../../../platform/async/http-cache';
import { CONTENT_CHECK_WORKER_ENTRIES, mapCheckWarmUrls } from '../../../pipelines/moderation/map-facts';
import { NEURAL_WORKER_ENTRY, neuralWarmUrls } from '../../../pipelines/stylize/file-facts';
import { siteUrl, workerFiles } from './worker-files';

type WindowFiles = 'contentCheck' | 'illustration';

const windowFilesAsked = new Set<WindowFiles>();

/** The files `kind`'s first run loads in this browser: its workers' chunks, then its runtime and data;
 *  the illustration's only on the full tier and where the engine can run it. */
async function windowFileUrls(kind: WindowFiles, tier: WarmTier): Promise<string[]> {
  const workers = workerFiles();
  const chunksOf = (entry: string): string[] => workers[entry]?.chunks.map(siteUrl) ?? [];
  if (kind === 'contentCheck') return [...CONTENT_CHECK_WORKER_ENTRIES.flatMap(chunksOf), ...await mapCheckWarmUrls()];
  if (tier !== 'full') return [];
  const neural = await neuralWarmUrls();
  return neural.length > 0 ? [...chunksOf(NEURAL_WORKER_ENTRY), ...neural] : [];
}

/** Fetches `kind`'s files ahead of its first run, one at a time, once per page, so that run seldom
 *  waits; nothing where the warm schedule fetches nothing (saved data, a slow link). */
export function prefetchWindowFiles(kind: WindowFiles): void {
  const tier = warmTier();
  if (tier === 'none' || tier === 'minimal' || windowFilesAsked.has(kind)) return;
  windowFilesAsked.add(kind);
  void windowFileUrls(kind, tier).then(async (urls) => {
    for (const url of new Set(urls)) if (!url.startsWith('data:')) await prefetchIntoCache(url);
  }).catch(() => {});
}

/** Forgets which files were fetched, as a new page would. */
export function __resetWindowFiles(): void {
  windowFilesAsked.clear();
}
