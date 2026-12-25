/* Taking the map to a place: the go-there command, aimed at the part of the window the panel leaves free. */
import type { CellBox } from '../../../agent/panel';
import { pressCommand } from '../../../editor/commands/run';
import { viewportSize } from '../../../platform/device/viewport/viewport-space';
import { visualRect } from '../../design/visual-rect';

/** The share of the free part's shorter side left as air around the place. */
const AIR = 0.12;

/** The fewest cells the map shows across and down a place: one changed cell drawn as large as the
 *  free part allows stands at the closest zoom, which says nothing of where on the map it is. */
const LEAST_CELLS = 12;

/** A run of `size` cells from `start`, widened about its middle to `LEAST_CELLS` and kept on the map's near side. */
function widened(start: number, size: number): { start: number; size: number } {
  const at = Math.max(0, start), span = Math.max(1, start + size - at);
  if (span >= LEAST_CELLS) return { start: at, size: span };
  return { start: Math.max(0, at - Math.floor((LEAST_CELLS - span) / 2)), size: LEAST_CELLS };
}

interface Part { left: number; top: number; width: number; height: number }

/** The largest of the four parts of the window beside, above and below `cover`; the window itself with none. */
function freePart(cover: Element | null | undefined): Part {
  const { width, height } = viewportSize();
  if (!cover) return { left: 0, top: 0, width, height };
  const over = visualRect(cover);
  const right = over.left + over.width, bottom = over.top + over.height;
  const parts: Part[] = [
    { left: right, top: 0, width: width - right, height },
    { left: 0, top: 0, width: over.left, height },
    { left: 0, top: 0, width, height: over.top },
    { left: 0, top: bottom, width, height: height - bottom },
  ];
  return parts.reduce((best, part) => (Math.max(0, part.width) * Math.max(0, part.height) > Math.max(0, best.width) * Math.max(0, best.height) ? part : best));
}

/** Glides the map's camera to `box` with its surroundings, into the part of the window `cover`
 *  (the panel) leaves free: the place fills that part as far as it fits, and a small place is shown
 *  among at least `LEAST_CELLS` cells each way. */
export function showPlace(box: CellBox, cover?: Element | null): void {
  const free = freePart(cover);
  const air = Math.min(free.width, free.height) * AIR;
  const across = widened(box.origin.x, box.width), down = widened(box.origin.y, box.height);
  pressCommand('camera.show_place', {
    x: across.start, y: down.start, width: across.size, height: down.size,
    window_left: free.left + air, window_top: free.top + air,
    window_width: Math.max(1, free.width - 2 * air), window_height: Math.max(1, free.height - 2 * air),
  });
}
