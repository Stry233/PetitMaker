/**
 * The one startup warm schedule: every lazy chunk and first-use file the normal flow would otherwise
 * load just in time, fetched once per page in priority order, at most two at a time.
 *
 * A cold visit runs it inside the boot's asset run (`editor/session/boot/boot-assets.ts`, which states
 * the run's shape and counts its items); a warm visit (no splash) starts it after the editor's first paint. Either way it is the same run: whichever asks first starts it and
 * the other joins. Code is loaded through the same memoized loaders its surfaces use; files only
 * reach the HTTP cache. `warmTier()` decides how much a device takes on; the decodes of the icons the
 * first screens show (`editor/session/boot/boot-icons.ts`), then the open map's 3D models (not on a slow connection), follow
 * the counted items on every tier (`decodeImage` decodes each once per page, so the icons a splash already decoded cost
 * nothing again).
 */
import { hasWebGL2, warmTier, type WarmTier } from '../../../platform/device/device-quality';
import { KEEPS_SEVERAL_MAPS, SUPPORTS_VIDEO_IMPORT } from '../../../platform/build/edition';
import { loadScene3D, loadSceneFor } from '../../../view/map3d/scene/preload';
import { useEditorStore } from '../../../state/store';
import { roadMaterialSettled } from '../../../view/shared/road/material';
import { loadProcRenderer, loadNeuralSession } from '../../../pipelines/stylize/loaders';
import { editionSurfaces } from '../handed-surfaces';
import { loadLegalDocView, loadMapRenderer, loadMapsWindow, loadPlanetImportWindow, loadPreview3D } from '../../chrome/loaders';
import { loadNewTagCard } from './loaders';
import { warmFiles } from './files';
import { decodeImage, prefetchIntoCache } from '../../../platform/async/http-cache';
import { nextIdle } from '../../../platform/async/idle';
import { bootIconUrls } from '../../../editor/session/boot/boot-icons';
import type { WarmItem, WarmRun } from '../../../editor/session/boot/boot-assets';

const CONCURRENCY = 2;
/** How many icons decode at once in the background. */
const DECODE_CONCURRENCY = 3;
/** The longest an item waits for an idle moment before it starts anyway, in ms. */
const IDLE_TIMEOUT_MS = 2000;

type Task = () => Promise<unknown>;

/** The code a tier warms, in the order the normal flow reaches it: the 3D view (scene and model
 *  table) and the road clipper it draws with, Help, the assistant, the export and illustration
 *  windows, the video import, then the rest. */
function codeTasks(tier: WarmTier): Task[] {
  if (tier === 'none') return [];
  const { loadHelpModal, loadPanelColumn, loadStylizeWindow, loadWhatsThisLayer } = editionSurfaces();
  const view3d: Task[] = hasWebGL2() ? [loadScene3D] : [];
  const help: Task[] = [loadHelpModal, loadWhatsThisLayer, loadMapRenderer];
  if (tier === 'minimal') return [...view3d, ...help];
  return [
    ...view3d, roadMaterialSettled,
    ...help,
    loadPanelColumn,
    loadPreview3D, loadStylizeWindow, loadProcRenderer, loadNeuralSession,
    ...(SUPPORTS_VIDEO_IMPORT ? [loadPlanetImportWindow] : []),
    ...(KEEPS_SEVERAL_MAPS ? [loadMapsWindow] : []),
    loadLegalDocView, loadNewTagCard,
  ];
}

/** The 3D models of what the open map holds, after the first screen's icons, so opening 3D draws
 *  them at once; a map edited later fetches the rest as 3D opens. Nothing on a slow connection. */
function mapModelTasks(tier: WarmTier): { run: Task }[] {
  if ((tier !== 'core' && tier !== 'full') || !hasWebGL2()) return [];
  return [{ run: async () => { const map = useEditorStore.getState().gridState; if (map) await loadSceneFor(map); } }];
}

/** The browser's next idle moment, so a warm item never starts inside a long task such as the 3D view's first build. */
const warmIdle = (): Promise<void> => nextIdle(IDLE_TIMEOUT_MS);

/** Runs `tasks` in order, at most `limit` at a time, calling `settled` after each; never rejects.
 *  The first task starts at once; each later one waits for `gate`. */
async function runLimited<T extends { run: Task }>(
  tasks: readonly T[], limit: number, settled: (task: T) => void, gate: () => Promise<void> = warmIdle,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < tasks.length) {
      const first = next === 0;
      const task = tasks[next++]!;
      if (!first) await gate();
      try { await task.run(); } catch { /* the surface reports its own failure when it opens */ }
      settled(task);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, lane));
}

interface Job extends WarmItem { readonly run: Task }

/** The item a job counts as, without its task. */
const itemOf = ({ url }: Job): WarmItem => Object.freeze(url === undefined ? {} : { url });

function createRun(tier: WarmTier): WarmRun {
  const listeners = new Set<(item: WarmItem) => void>();
  let jobs: Job[] = [];
  const done: WarmItem[] = [];
  const tick = (job: Job): void => {
    const item = itemOf(job);
    done.push(item);
    for (const listener of listeners) listener(item);
  };
  let rushes = 0;
  /** Counted items waiting for an idle moment, released at once by `rush`. */
  const idling = new Set<() => void>();
  const gate = (): Promise<void> => (rushes > 0 ? Promise.resolve() : new Promise((resolve) => {
    const go = (): void => { idling.delete(go); resolve(); };
    idling.add(go);
    void warmIdle().then(go);
  }));
  let plan!: () => void;
  const planned = new Promise<void>((resolve) => { plan = resolve; });
  const settled = (async () => {
    const code = codeTasks(tier);
    const fetchJob = (url: string): Job => ({ url, run: () => prefetchIntoCache(url) });
    jobs = [...code.map((run): Job => ({ run })), ...warmFiles(tier).map(fetchJob)];
    plan();
    await runLimited(jobs, CONCURRENCY, tick, gate);
    const decodes = bootIconUrls().filter((url) => !url.startsWith('data:')).map((url) => ({ run: () => decodeImage(url) }));
    void runLimited(decodes, DECODE_CONCURRENCY, () => {}).then(() => runLimited(mapModelTasks(tier), 1, () => {}));
  })();
  return {
    items: () => jobs.map(itemOf),
    settledItems: () => [...done],
    planned,
    settled,
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
    rush: () => {
      rushes++;
      for (const go of [...idling]) go();
      let held = true;
      return () => { if (held) { held = false; rushes--; } };
    },
  };
}

let run: WarmRun | null = null;

/** The page's warm run, started on first call. */
export function startWarm(): WarmRun {
  return run ??= createRun(warmTier());
}
