/*
 * Where a helper's tag stands: the selection card's own placement (`chrome/floating/selection-card-layout.ts`)
 * against the box the helper's area is drawn in, kept to the map's part of the window and clear of a
 * panel standing free on the map. All lengths are visual px.
 */
import { CARD_ARROW, CARD_NAME_MAX, CARD_NAME_MIN, CARD_ROW } from '../../chrome/floating/card-plate';
import {
  cardArrow, placeFittedCard, type Area, type CardSide, type ScreenBounds, type ShownPlacement, type ViewportSize,
} from '../../chrome/floating/selection-card-layout';
import type { WindowBox } from './map-part';

/** A tag's row as drawn: its name at its natural width, the rest of the row, and its height. */
export interface TagSize { title: number; others: number; h: number }

/** Clear air a tag keeps from a free panel's box. */
const PANEL_GAP = 8;

const overlaps = (a: Area, b: Area): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const grown = (a: Area, by: number): Area => ({ left: a.left - by, top: a.top - by, right: a.right + by, bottom: a.bottom + by });
const areaOf = (box: WindowBox): Area => ({ left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height });

/**
 * The place of a tag for the area drawn in `bounds`, or null where the tag does not stand: the area
 * is off the map's part of the window `map`, or under the free panel `panel`, or no room beside the
 * panel holds the tag. `prefer` is the side the tag stood on, which it keeps while the camera moves;
 * `zoom` is the zoom the tag is drawn under.
 */
export function placeTag(
  bounds: ScreenBounds, size: TagSize, viewport: ViewportSize,
  { map, panel, prefer, zoom }: { map: Area; panel: WindowBox | null; prefer?: CardSide; zoom: number },
): { placement: ShownPlacement; titleCap: number } | null {
  const drawn: Area = {
    left: Math.max(bounds.x, map.left), top: Math.max(bounds.y, map.top),
    right: Math.min(bounds.x + bounds.w, map.right), bottom: Math.min(bounds.y + bounds.h, map.bottom),
  };
  if (drawn.right <= drawn.left || drawn.bottom <= drawn.top) return null;
  const cover = panel ? areaOf(panel) : null;
  if (cover && drawn.left >= cover.left && drawn.right <= cover.right && drawn.top >= cover.top && drawn.bottom <= cover.bottom) return null;
  // The tag names the part of the area the map shows, as a card names the part of a selection on the window.
  const shown: ScreenBounds = { x: drawn.left, y: drawn.top, w: drawn.right - drawn.left, h: drawn.bottom - drawn.top };
  // The whole map first, then the room on each side of a panel standing on it.
  const rooms: Area[] = cover ? [
    map, { ...map, left: Math.max(map.left, cover.right) }, { ...map, right: Math.min(map.right, cover.left) },
    { ...map, bottom: Math.min(map.bottom, cover.top) }, { ...map, top: Math.max(map.top, cover.bottom) },
  ] : [map];
  for (const room of rooms) {
    const fit = placeFittedCard(shown, size, { h: size.h, body: 0 }, viewport, {
      areaAt: () => room, titleMin: CARD_NAME_MIN * zoom, titleMax: CARD_NAME_MAX * zoom, arrow: cardArrow(CARD_ROW, CARD_ARROW, zoom),
      ...(prefer ? { prefer } : {}),
    });
    const p = fit.placement;
    if (!p.visible) return null;
    const row: Area = { left: p.left, top: p.top, right: p.left + fit.size.w, bottom: p.top + fit.size.h };
    if (row.left < room.left || row.right > room.right || row.top < room.top || row.bottom > room.bottom) continue;
    if (cover && overlaps(row, grown(cover, PANEL_GAP))) continue;
    return { placement: p, titleCap: fit.titleCap };
  }
  return null;
}
