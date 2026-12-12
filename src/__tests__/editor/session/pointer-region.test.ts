// @vitest-environment jsdom
/** The region the load meter and its window read follows the pointer over the live map, and a newly
 *  opened map starts from no region rather than one the previous map's pointer left. */
import { afterEach, expect, it, vi } from 'vitest';
import { setActiveView } from '../../../view/active-view';
import type { ActiveView } from '../../../tools/pointer/runtime';
import { getPointerRegion, watchPointerRegion } from '../../../editor/session/pointer-region';
import { chunkAtClient } from '../../../editor/host/map-pointer';
import { setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  setActiveView(null);
  vi.useRealTimers();
});

/** One client px per map cell, so a client point names the cell under it. */
const view = {
  projection: { screenToPoint: (x: number, y: number) => ({ x, y }), cellToScreen: (x: number, y: number) => ({ x, y }) },
  overlay: {},
} as unknown as ActiveView;

/** jsdom has no PointerEvent; the listener reads only the target and the client point. */
function moveOverMap(x: number, y: number): void {
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
  canvas.remove();
}

it('follows the pointer over the map and forgets it when another map opens', () => {
  setStoreState({ gridState: makeState(120, 120) });
  setActiveView(view);
  stop = watchPointerRegion();
  moveOverMap(100, 100);
  const far = getPointerRegion();
  expect(far).not.toBeNull();

  setStoreState({ gridState: makeState(20, 20) });
  expect(getPointerRegion()).toBeNull();
});

it('[UI-98] names the region the pointer came to rest in after a quick move', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  setStoreState({ gridState: makeState(120, 120) });
  setActiveView(view);
  stop = watchPointerRegion();
  moveOverMap(2, 2);
  const start = getPointerRegion();
  // The rest of the move arrives before the next sample is due.
  moveOverMap(60, 60);
  moveOverMap(100, 100);
  vi.runOnlyPendingTimers();

  expect(getPointerRegion()).toEqual(chunkAtClient(100, 100));
  expect(getPointerRegion()).not.toEqual(start);
});
