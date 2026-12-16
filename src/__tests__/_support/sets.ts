/**
 * Readings of furniture sets for tests, kept apart from the composer so they judge it rather than
 * repeat it: a piece's footprint, the way its front faces, and whether pieces are mirrored about a
 * line. A front faces +y at rotation 0 and turns a quarter clockwise per step (`V-PLACE-DOOR`'s door).
 */
import { getRotatedSize } from '../../core/grid/footprint';
import type { Rect } from '../../core/grid/rect';
import type { Rotation } from '../../core/model/types';
import { FURNISHING_FRONTS } from '../../config/catalog/furnishing';
import { getCatalogItem } from '../../state/catalog/catalog';

/** A piece as a plan or the map holds it: its item, top-left anchor and turn. */
export interface Piece { readonly catalogId: string; readonly x: number; readonly y: number; readonly rotation: Rotation }

export function pieceRect(p: Piece): Rect {
  const { w, h } = getRotatedSize(getCatalogItem(p.catalogId)!, p.rotation);
  return { x: p.x, y: p.y, w, h };
}

/** The way a front at each rotation faces. */
export const FRONT: Readonly<Record<Rotation, { x: number; y: number }>> = {
  0: { x: 0, y: 1 }, 90: { x: -1, y: 0 }, 180: { x: 0, y: -1 }, 270: { x: 1, y: 0 },
};

const rotationFacing = (v: { x: number; y: number }): Rotation =>
  (Object.entries(FRONT).find(([, f]) => f.x === v.x && f.y === v.y)![0] as unknown as Rotation);

/** Whether `p`'s item has a front a set turns. */
export const hasFront = (p: Piece): boolean => FURNISHING_FRONTS[getCatalogItem(p.catalogId)!.furnishing!.part];

/** The centre of `p`'s footprint. */
export function centreOf(p: Piece): { x: number; y: number } {
  const r = pieceRect(p);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * Whether `pieces` are mirrored about the line `x = twice / 2` (`axis` x) or `y = twice / 2` (`axis`
 * y): every piece has an image of the same item on its reflected footprint, a piece with a front
 * facing the reflected way and any other turned as it is.
 */
export function mirroredAbout(pieces: readonly Piece[], axis: 'x' | 'y', twice: number): boolean {
  const key = (p: Piece): string => `${p.catalogId}@${p.x},${p.y}:${p.rotation}`;
  const held = new Set(pieces.map(key));
  return pieces.every((p) => {
    const r = pieceRect(p);
    const f = FRONT[p.rotation];
    const rotation = hasFront(p) ? rotationFacing(axis === 'x' ? { x: -f.x, y: f.y } : { x: f.x, y: -f.y }) : p.rotation;
    const image = axis === 'x' ? { ...p, x: twice - r.x - r.w, rotation } : { ...p, y: twice - r.y - r.h, rotation };
    return held.has(key(image));
  });
}

/** The outline of `pieces`. */
export function outlineOf(pieces: readonly Piece[]): Rect {
  const rects = pieces.map(pieceRect);
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

/** Whether `pieces` are mirrored about the line down (`x`) or across (`y`) the middle of their outline. */
export function mirroredInOutline(pieces: readonly Piece[], axis: 'x' | 'y'): boolean {
  const o = outlineOf(pieces);
  return mirroredAbout(pieces, axis, axis === 'x' ? 2 * o.x + o.w : 2 * o.y + o.h);
}
