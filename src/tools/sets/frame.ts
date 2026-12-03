/* A set plan at a place on a map: where its frame stands centred in a rect, and the objects its
 * pieces would be there, which each caller lays through its own placement. */
import type { Direction } from '../../core/grid/directions';
import type { Rect } from '../../core/grid/rect';
import type { MacroCoord, PlacedObject } from '../../core/model/types';
import type { SetPlan } from './compose';

/** Where `plan`'s frame stands centred in `rect`, both in whole cells. An odd spare cell falls at the
 *  right and the bottom, save along the axis of a set that opens to `opens`, where it falls on the
 *  open side, so mirrored rects hold mirrored sets opening to opposite sides. */
export function centredIn(plan: Pick<SetPlan, 'w' | 'h'>, rect: Rect, opens?: Direction): MacroCoord {
  const spareX = rect.w - plan.w, spareY = rect.h - plan.h;
  return {
    x: rect.x + (opens === 'west' ? Math.ceil(spareX / 2) : Math.floor(spareX / 2)),
    y: rect.y + (opens === 'north' ? Math.ceil(spareY / 2) : Math.floor(spareY / 2)),
  };
}

/** The pieces of `plan` with its frame's top-left at `at` (half cells allowed), as the objects they
 *  would be, in laying order, each id naming its place in that order. */
export function piecesAt(plan: SetPlan, at: MacroCoord): PlacedObject[] {
  return plan.pieces.map((p, i) => ({
    id: `set-piece-${i}`, catalogId: p.catalogId, position: { x: at.x + p.x, y: at.y + p.y }, rotation: p.rotation, elevation: 0,
  }));
}
