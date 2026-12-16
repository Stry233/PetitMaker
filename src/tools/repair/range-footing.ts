/**
 * The least terrain outside a frame that keeps what stands inside it legal, laid on a map holding
 * only the frame's content (`io/export/partial-map.ts`, `io/import/terrain-sheet.ts`). Nothing inside the frame changes.
 *
 * Water inside meets a wall of mountain at its own level in each outside neighbour lower than it, so
 * the cut opens no face. A mountain at a layer the base rule reaches (`BASE_SUPPORT`) gets its
 * window's outside cells raised to the lowest support the rule accepts, `reach` layers down, and each
 * raised cell that the rule reaches gets its own base the same way, so the base steps down `reach`
 * layers a ring until the ground carries it. A waterfall inside whose front row runs outside gets that
 * row's outside cells raised to the level its inside cells share, as the uniformity rule asks. On a map
 * whose frame was cut from a legal map, a base cell is no higher than that map had it: the support the
 * rule found there stood at least as high.
 */
import { BASE_SUPPORT } from '../../core/game/profile';
import type { MapFrame } from '../../core/grid/map-chunks';
import { structuralTop } from '../../core/domain/terrain/terrain-surface';
import { cellElevation } from '../../core/domain/terrain/waterfall-geometry';
import { bumpCellsVersion, createDefaultTerrainCell } from '../../core/model/grid-model';
import { TerrainType, type GridState } from '../../core/model/types';
import { waterfallFronts } from '../../rules/terrain/waterfall-uniformity';
import { createDefaultRegistry } from '../../rules';
import { isLegalMap } from '../../rules/legality';
import { clearUnderLandmarks } from './landmark-clearance';

const HALF_WINDOW = (BASE_SUPPORT.window - 1) / 2;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Rounds of waterfall rows and the bases they call for; each round only raises, so a few settle it. */
const ROUNDS = 4;

/** Raises the cells outside `frame` on `state` to the least terrain its content needs; how many it raised. */
function footFrame(state: GridState, frame: MapFrame): number {
  const right = frame.x + frame.width, bottom = frame.y + frame.height;
  const inside = (x: number, y: number) => x >= frame.x && x < right && y >= frame.y && y < bottom;
  const cellAt = (x: number, y: number) => state.cells[y]?.[x];
  const solid = (x: number, y: number) => { const t = cellAt(x, y)?.terrain; return t ? structuralTop(t) : 0; };
  const needsBase: { x: number; y: number; level: number }[] = [];
  let raised = 0;

  const raise = (x: number, y: number, level: number) => {
    const cell = cellAt(x, y);
    if (!cell || inside(x, y) || solid(x, y) >= level) return;
    cell.terrain = createDefaultTerrainCell(TerrainType.Mountain, level);
    raised++;
    if (level >= BASE_SUPPORT.fromLayer) needsBase.push({ x, y, level });
  };

  // Only cells within a base window or a side of the frame can lean on what lies outside it.
  for (let y = Math.max(0, frame.y); y < bottom; y++) {
    for (let x = Math.max(0, frame.x); x < right; x++) {
      const t = cellAt(x, y)?.terrain;
      if (!t) continue;
      const nearEdge = x - frame.x < HALF_WINDOW || right - 1 - x < HALF_WINDOW || y - frame.y < HALF_WINDOW || bottom - 1 - y < HALF_WINDOW;
      if (!nearEdge) continue;
      if (t.type === TerrainType.Water) {
        for (const [dx, dy] of SIDES) raise(x + dx, y + dy, t.elevation);
      } else if (structuralTop(t) >= BASE_SUPPORT.fromLayer) {
        needsBase.push({ x, y, level: structuralTop(t) });
      }
    }
  }
  const lay = () => {
    while (needsBase.length) {
      const { x, y, level } = needsBase.pop()!;
      const support = Math.max(1, level - BASE_SUPPORT.reach);
      for (let dy = -HALF_WINDOW; dy <= HALF_WINDOW; dy++) {
        for (let dx = -HALF_WINDOW; dx <= HALF_WINDOW; dx++) if (dx || dy) raise(x + dx, y + dy, support);
      }
    }
  };
  // A front row's level is what its inside cells share; a row whose inside cells disagree is left as it is.
  const evenFronts = () => {
    const before = raised;
    for (let y = Math.max(0, frame.y); y < bottom; y++) {
      for (let x = Math.max(0, frame.x); x < right; x++) {
        for (const row of waterfallFronts(state, x, y)) {
          const levels = new Set(row.filter((c) => inside(c.x, c.y)).map((c) => cellElevation(state, c.x, c.y)));
          if (levels.size !== 1) continue;
          const [level] = levels;
          for (const c of row) if (!inside(c.x, c.y)) raise(c.x, c.y, level!);
        }
      }
    }
    return raised > before;
  };
  lay();
  for (let round = 0; round < ROUNDS && evenFronts(); round++) lay();
  if (raised) bumpCellsVersion(state);
  return raised;
}

/** Stands `frame`'s content on `state` as a map of a range opens: the least base outside it, then, where a
 *  rule is still broken, the repair an opened map gets, so the map opens with nothing to repair. */
export function standFrame(state: GridState, frame: MapFrame): void {
  footFrame(state, frame);
  const rules = createDefaultRegistry();
  if (!isLegalMap(state, rules)) clearUnderLandmarks(state, rules);
}
