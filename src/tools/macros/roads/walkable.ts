/**
 * What a road run can walk, and what it reaches.
 *
 * Two facts; everything else is a caller's argument:
 *   - `networkCells` — the cells the network occupies. A road tile, a bridge deck, a ramp deck.
 *   - `floodFrom` — what a 4-connected walk reaches, given whatever the caller counts as passable.
 */
import { NEIGHBORS4 } from '../../../core/grid/directions';
import { objectRect } from '../../../state/objects/object-geometry';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { type GridState, type PlacedObject } from '../../../core/model/types';
import { isCoatingItem, isSurfacePrint, isCrossing } from '../../../core/model/catalog/traits';
import { cellKey, mapGrid, ringAround } from '../../../core/grid/rect';
import { getObjectIndex } from '../../../state/objects/object-index';

interface NetworkCells {
  /** Every cell the network occupies: pavement and decks, plus each deck's apron when asked for. */
  cells: Set<number>;
  /** The deck cells alone. A deck is walkable but is not a surface a tile may be laid on: it is
   *  already the road there, and a tile on one stands at the height of the ground beneath it. */
  decks: Set<number>;
}

/**
 * The network as it stands on `state`.
 *
 * `aprons` widens each deck by its 4-neighbours. A crossing's transition cell often refuses a tile
 * (the `flat` trait sees the change of level), so the pavement either side of a deck is one piece
 * with a legitimate one-cell gap at each end. A caller asking which cells are paved wants it off; one
 * asking what can be walked wants it on.
 */
export function networkCells(
  state: GridState, W: number, H: number, opts: { aprons?: boolean } = {},
): NetworkCells {
  const { inB } = mapGrid(W, H);
  const cells = new Set<number>();
  const decks = new Set<number>();
  const aprons: number[] = [];
  for (const o of state.objects.values()) {
    const item = getCatalogItem(o.catalogId);
    const deck = isCrossing(item);
    if (isSurfacePrint(item) || (!isCoatingItem(item) && !deck)) continue;
    const r = objectRect(o);
    // Floor the origin: a halfStep deck anchors on the half grid and still occupies whole cells.
    for (let y = Math.floor(r.y); y < r.y + r.h; y++) {
      for (let x = Math.floor(r.x); x < r.x + r.w; x++) {
        if (!inB(x, y)) continue;
        const i = y * W + x;
        cells.add(i);
        if (!deck) continue;
        decks.add(i);
        if (opts.aprons) for (const [dx, dy] of NEIGHBORS4) if (inB(x + dx, y + dy)) aprons.push((y + dy) * W + (x + dx));
      }
    }
  }
  for (const i of aprons) cells.add(i);
  return { cells, decks };
}

/** The network is not a destination: the road surfaces plus the crossings that carry one over water
 *  or a step. These pieces are exactly what a road macro lays, so they are also exactly
 *  what it must not read back as somewhere to go. */
export function isNetworkPiece(obj: PlacedObject): boolean {
  const item = getCatalogItem(obj.catalogId);
  return isCoatingItem(item) || isCrossing(item);
}

/** Whether pavement already touches this object: any cell of the ring one step out from its
 *  footprint carries a coating. "The street is already at the door" for anything with a footprint,
 *  the same reading `gateAlreadyPaved` gives a gate strip. */
export function pavementTouches(state: GridState, rect: { x: number; y: number; w: number; h: number }): boolean {
  const { roadByCell } = getObjectIndex(state);
  return ringAround(rect).some((c) => roadByCell.has(cellKey(c.x, c.y)));
}
