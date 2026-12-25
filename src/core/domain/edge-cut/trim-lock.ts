import { TerrainType, type Corners, type GridState, type MacroCoord } from '../../model/types';
import { getCell } from '../../model/grid-model';
import { DIRECTION_SIDE, SIDES, SIDE_DELTA } from '../../grid/directions';
import { CORNERS, cornersOnSide, mapCorners } from '../../model/corners';
import { terrainSolidAt, solidTopOf, structuralTop } from '../terrain/terrain-surface';
import { waterfallFacesAt } from '../terrain/waterfall-geometry';

type LockedCorners = [boolean, boolean, boolean, boolean];

/** The corners of the terrain cell at (x, y) that must stay square where it stands. A road tile is
 *  not locked corner by corner: `road-cut-states.ts:roadCuts` lists the cuts it may hold. */
export function computeLockedCorners(state: GridState, x: number, y: number): LockedCorners {
  const locked: LockedCorners = [false, false, false, false];
  const cell = getCell(state.cells, x, y);
  if (!cell?.terrain) return locked;
  const type = cell.terrain.type;
  // An outer cut lives on the cell's real base, so judge the seam at the base tier — for a gamma patch
  // that's `patchBase` (structuralTop), not the higher fillet tier.
  const elevation = structuralTop(cell.terrain);

  // Waterfall-cell: a water cell carrying a waterfall face is the fall. Its corners on the drop side
  // are locked below. A corner away from the flow is free only where the cell's two edge neighbours
  // and the diagonal one are all mountain standing at the water's own level: a pond's corner dug
  // into a mountain, which the game cuts too. Anywhere else (a back wall one cell wide with lower
  // ground on the diagonal, a taller wall behind) the geometry below would read the corner free,
  // and a cut there rounds the falling water against ground it does not meet, so it stays square.
  // (A rimmed pool has no face and rounds by the ordinary geometry.)
  const fall = type === TerrainType.Water && !cell.terrain.patchOnly && waterfallFacesAt(state, x, y).length > 0;
  const bankedAt = (i: number): boolean => [...CORNERS[i]!.edges, CORNERS[i]!.diagonal]
    .every(([dx, dy]) => solidTopOf(getCell(state.cells, x + dx, y + dy)?.terrain, TerrainType.Mountain) === elevation);

  // Geometry: a corner is free (cuttable) only if it is a convex corner of the silhouette at this
  // cell's layer. An edge neighbour pins it when it holds same-type mass at this layer (same height
  // or taller); a lower same-type step does not, so the high side rounds down toward the low.
  // Diagonal neighbours never pin.
  // Policy, edge-judged:
  //   waterfall lip: elevated water never cuts toward a drop (void or lower terrain).
  //   bank: a mountain meeting water on exactly one edge of a corner keeps it, or the water would
  //      be left unbanked; with water on both edges it is a tip in the water and still rounds.
  //   waterfall frame: cap mountains flanking a waterfall face keep their flow-side corners
  //      square (via waterfallFacesAt below).
  for (let i = 0; i < 4; i++) {
    if (fall && !bankedAt(i)) locked[i] = true;
    let waterEdges = 0;
    for (const [dx, dy] of CORNERS[i]!.edges) {
      const n = getCell(state.cells, x + dx, y + dy)?.terrain;
      if (n?.type === TerrainType.Water) waterEdges++;
      const isDrop = type === TerrainType.Water && elevation >= 1
        && Math.max(solidTopOf(n, TerrainType.Water), solidTopOf(n, TerrainType.Mountain)) < elevation;
      // same-type mass solid at this layer (same-height or taller) covers the corner → not convex here.
      if (terrainSolidAt(n, type, elevation) || isDrop) locked[i] = true;
    }
    // Bank: a mountain that meets water at a corner holds the water's bank → that corner is locked, unless
    // it is a true islet/peninsula tip: water on both edges and the mountain does not continue on the
    // diagonal. If the same-type mass continues diagonally (a block reaching this layer), the two water
    // edges are a diagonal water pinch around continuous terrain — a bank, not a tip → locked, mirroring the
    // mountain Γ pinch (whose lower/continuing diagonal also doesn't enclose). A ground or water diagonal =
    // a genuine rock/peninsula → free. This keeps the cut type-agnostic: m+m / m+w / w+w behave identically
    // at a pinch, on the ground or on a base.
    if (type === TerrainType.Mountain && waterEdges >= 1) {
      const d = CORNERS[i]!.diagonal;
      const diag = getCell(state.cells, x + d[0], y + d[1])?.terrain;
      if (waterEdges === 1 || terrainSolidAt(diag, type, elevation)) locked[i] = true;
    }
  }
  if (type === TerrainType.Mountain) {
    // Waterfall-frame: a water neighbour at this cap's exact elevation with a capped waterfall face
    // locks the cap's corners that lie both on the face's flow side and on the side facing that
    // water, the lip of the fall; the cap's corners away from the water cut as usual.
    for (const side of SIDES) {
      const [dx, dy] = SIDE_DELTA[side];
      const n = getCell(state.cells, x + dx, y + dy)?.terrain;
      if (!n || n.type !== TerrainType.Water || n.patchOnly || n.elevation !== elevation) continue;
      for (const face of waterfallFacesAt(state, x + dx, y + dy)) {
        for (const i of cornersOnSide(DIRECTION_SIDE[face.flowDirection])) {
          if (CORNERS[i]!.sides.includes(side)) locked[i] = true;
        }
      }
    }
  }
  return locked;
}

/**
 * `corners` as the locks at `at` leave them: every locked corner square, and `corners` itself
 * when no locked corner is cut. A cut made for another place (a blueprint's, a carried build's)
 * lands through this, as the cut repair squares a cut its neighbours have since pinned.
 */
export function cutWithinLocks(state: GridState, at: MacroCoord, corners: Corners): Corners {
  const locked = computeLockedCorners(state, at.x, at.y);
  return corners.some((c, i) => locked[i] && c !== 'square') ? mapCorners(corners, (c, i) => (locked[i] ? 'square' : c)) : corners;
}
