import { tourTargetSelector, type TourTargetId } from './steps';
import { laidOutHeight, visualRect, type VisualRect } from '../../design/visual-rect';
import { viewportSize } from '../../../platform/device/viewport/viewport-space';
import { rectsBounds } from '../../../core/grid/rect';
import type { Box } from './place-beside';

/** The first carrier of `id` that has laid out and stands at least partly on screen. */
function shownRect(id: TourTargetId): VisualRect | null {
  const { width, height } = viewportSize();
  for (const el of document.querySelectorAll(tourTargetSelector(id))) {
    const rect = visualRect(el);
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.left + rect.width <= 0 || rect.top + rect.height <= 0 || rect.left >= width || rect.top >= height) continue;
    return rect;
  }
  return null;
}

/**
 * The live screen box around every target of `ids` that is shown, or null when none is.
 *
 * Measured rather than looked up because three separate factors scale this chrome (the menu's
 * viewport-height mapping, the chrome zoom and the persisted uiZoom), so a rect is the only form
 * that is correct on every screen. A zero-sized rect reads as absent: an element that has not laid
 * out yet would otherwise put the spotlight at the origin.
 */
export function measureTargets(ids: readonly TourTargetId[]): Box | null {
  if (typeof document === 'undefined') return null;
  const box = rectsBounds(ids.flatMap((id) => {
    const r = shownRect(id);
    return r ? [{ x: r.left, y: r.top, w: r.width, h: r.height }] : [];
  }));
  return box && { left: box.x, top: box.y, width: box.w, height: box.h };
}

/** How tall a scroller's content stands, in its own px and unrounded: the extent its content is drawn
 *  over, which the scroller clips but neither moves nor rounds. `scale` is drawn px per own px. */
function scrolledContentHeight(el: HTMLElement, scale: number): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect().height / scale;
}

/** How tall one card's stand-in stands at its natural height: each part at its own, a scroller at its
 *  content's, with the gaps between them. */
function standInHeight(column: HTMLElement, scale: number): number {
  const parts = [...column.children].filter((part): part is HTMLElement => part instanceof HTMLElement);
  const gap = parseFloat(getComputedStyle(column).rowGap) || 0;
  return parts.reduce((sum, part) => sum + (/auto|scroll/.test(getComputedStyle(part).overflowY) ? scrolledContentHeight(part, scale) : laidOutHeight(part)), 0)
    + gap * Math.max(0, parts.length - 1);
}

/**
 * How tall an upright sheet's screen stands beside its reel's clip, in card px: the screen less the
 * clip, with the words' place (the parent of `room`, where every card's words stand unseen) at the
 * tallest card's natural height. That height is read off the stand-ins themselves, which the clip never
 * resizes: read off the place, which the clip squeezes or frees, the room would follow the reel's
 * own height and hand it back a step a frame. Every length is read unrounded (`laidOutHeight`).
 */
export function sheetRoomBesideClip(screen: HTMLElement, clip: HTMLElement | null, room: HTMLElement | null): number {
  const clipH = clip ? laidOutHeight(clip) : 0;
  const place = room?.parentElement;
  const own = laidOutHeight(screen);
  if (!room || !place || own <= 0) return own + screen.scrollHeight - screen.clientHeight - clipH;
  const scale = screen.getBoundingClientRect().height / own || 1;
  const words = Math.max(0, ...[...room.children].map((column) => standInHeight(column as HTMLElement, scale)));
  return own - laidOutHeight(place) + words - clipH;
}
