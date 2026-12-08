/**
 * A cursor drawn into a picture as an image (the tour's gesture diagrams, the Help figures' pointer):
 * the app's own art at one drawn size, hung from its hotspot so the element's origin is the acting
 * pixel.
 */
import { cursorArt } from '../../../assets/cursors/cursor-art';
import { CURSORS, CURSOR_SIZE, type CursorId } from '../../../assets/cursors/cursor-spec';

/** Cursor `id`'s art at the size the live cursor draws it, so a pictured pointer reads as the real
 *  one, with the offset that puts its hotspot on the origin; null for an id with no drawing. */
export function picturedCursor(id: CursorId): { url: string; left: number; top: number; width: number; height: number } | null {
  const url = cursorArt(id);
  if (!url) return null;
  const { hotspot, size = [CURSOR_SIZE, CURSOR_SIZE] } = CURSORS[id];
  return { url, left: -hotspot[0], top: -hotspot[1], width: size[0], height: size[1] };
}
