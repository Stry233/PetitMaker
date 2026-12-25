/**
 * The chunk the pointer is over on the live map, which the load meter and its window read: null until
 * the pointer has been over the map, and again whenever another map opens, so a reading never names a
 * region of the map before. Its identity changes only on a crossing.
 */
import { createSignal } from '../../core/base/signal';
import { clientPoint } from '../../platform/device/viewport/viewport-space';
import { useEditorStore } from '../../state/store';
import { chunkAtClient } from '../host/map-pointer';

/** How often the pointer is turned into a region. Fast enough that crossing a boundary reads as
 *  immediate, slow enough that a 3D surface pick is not run every frame. */
const SAMPLE_MS = 100;

const pointerRegion = createSignal<{ cx: number; cy: number } | null>(null);

function setPointerRegion(at: { cx: number; cy: number } | null): void {
  const was = pointerRegion.get();
  if (was === at || (was && at && was.cx === at.cx && was.cy === at.cy)) return;
  pointerRegion.emit(at);
}

export function getPointerRegion(): { cx: number; cy: number } | null {
  return pointerRegion.get();
}

export function subscribePointerRegion(listener: () => void): () => void {
  return pointerRegion.subscribe(listener);
}

/** Samples the pointer over the map canvas into the region, and clears it as another map opens;
 *  returns the stop. A move that arrives before the next sample is due is sampled when it falls due,
 *  so the reading names where the pointer came to rest. */
export function watchPointerRegion(): () => void {
  let last = -Infinity;
  let waiting: { x: number; y: number } | null = null;
  let due: ReturnType<typeof setTimeout> | null = null;
  const sample = (x: number, y: number): void => {
    last = performance.now();
    const at = chunkAtClient(x, y);
    if (at) setPointerRegion(at);
  };
  const drop = (): void => {
    if (due !== null) clearTimeout(due);
    due = null;
    waiting = null;
  };
  const onMove = (e: PointerEvent): void => {
    // Only a pointer over the map canvas points at a region; the panels over it do not.
    if (!(e.target instanceof HTMLCanvasElement)) return;
    const { x, y } = clientPoint(e);
    const wait = SAMPLE_MS - (performance.now() - last);
    if (wait <= 0) {
      drop();
      sample(x, y);
      return;
    }
    waiting = { x, y };
    due ??= setTimeout(() => {
      const at = waiting;
      drop();
      if (at) sample(at.x, at.y);
    }, wait);
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  // The live grid is mutated in place, so a new grid is a newly opened map.
  const offMap = useEditorStore.subscribe((next, previous) => {
    if (next.gridState === previous.gridState) return;
    drop();
    setPointerRegion(null);
  });
  return () => {
    window.removeEventListener('pointermove', onMove);
    offMap();
    drop();
    setPointerRegion(null);
  };
}
