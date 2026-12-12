/**
 * Whether a place on the map is in the user's sight, for chrome that shows a place only where the
 * map does not: one projected point against the window and the surfaces standing over the map.
 */
import type { Rect } from '../../../core/grid/rect';
import type { ScreenBox, ViewProjection } from '../../../tools/pointer/runtime';

const holds = (box: ScreenBox, x: number, y: number): boolean =>
  x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;

/**
 * Whether the map rectangle `box` (in cells) is in sight: its centre is drawn inside `screen` and
 * under none of `covers`, all in client px. A centre behind the camera is out of sight.
 */
export function placeInSight(
  projection: Pick<ViewProjection, 'cellToScreen'>, box: Rect, screen: ScreenBox, covers: readonly ScreenBox[] = [],
): boolean {
  const at = projection.cellToScreen(box.x + box.w / 2, box.y + box.h / 2);
  if (at.behind) return false;
  return holds(screen, at.x, at.y) && !covers.some((cover) => holds(cover, at.x, at.y));
}
