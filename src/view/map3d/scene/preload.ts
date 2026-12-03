/**
 * The 3D scene chunk (three.js and, through the model registry, the catalog's model loaders), loaded
 * once for every caller: the 3D view, the export stills and the startup warm schedule.
 *
 * When it matters most is a cold load with 3D as the saved view. `Editor3DCanvas`'s own effect
 * cannot start the fetch any earlier than it runs, and it is a later sibling than `PixiCanvas`,
 * whose mount effect synchronously builds the whole 2D renderer first, so a fetch started there
 * queues behind work that session was never going to show. `preloadScene3D` from the entry point
 * overlaps React's first mount and everything the 2D side does. A session opening in 2D gets the
 * chunk from the warm schedule right after its first paint.
 */
import { memoLoad } from '../../../platform/async/memo-load';
import type { GridState } from '../../../core/model/types';

export const loadScene3D = memoLoad(() => import('./map-renderer'));

/** The scene chunk with the models of every object on `state`'s map: what a scene built for that map
 *  awaits, so no object shows up after the first frame. */
export async function loadSceneFor(state: GridState): ReturnType<typeof loadScene3D> {
  const scene = await loadScene3D();
  await scene.MapRenderer3D.prepare(state);
  return scene;
}

/** Start fetching the scene now; the real load reports any failure. */
export function preloadScene3D(): void {
  void loadScene3D().catch(() => {});
}
