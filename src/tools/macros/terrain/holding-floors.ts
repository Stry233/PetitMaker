/** The steps a clear leaves standing so that the terrain beyond it is still held up and its water still contained. */
import { cellKey } from '../../../core/grid/rect';
import { BASE_SUPPORT } from '../../../core/game/profile';
import { getCell } from '../../../core/model/grid-model';
import { TerrainType, type GridState, type MacroCoord } from '../../../core/model/types';
import { surfaceElevation } from '../../../core/domain/terrain/terrain-surface';

const HALF_WINDOW = (BASE_SUPPORT.window - 1) / 2;

/**
 * The level each cleared terrain cell keeps, for the cells that cannot go flat: a mountain of
 * level N >= `BASE_SUPPORT.fromLayer` left standing needs its window held at N - reach (V-MTN-03),
 * which the cells so held need in turn, and water left standing at level e needs a cleared cell
 * beside it to stand at e so that it gains no open face (V-WTR-02). A cell never rises above the
 * level it had.
 */
export function holdingFloors(state: GridState, cleared: readonly MacroCoord[]): Map<string, number> {
  const clearing = new Map(cleared.map((c) => [cellKey(c.x, c.y), c]));
  const level = (x: number, y: number): number => {
    const t = getCell(state.cells, x, y)?.terrain;
    return !t || t.type === TerrainType.None ? 0 : surfaceElevation(t);
  };
  const floors = new Map<string, number>();
  const sources: { x: number; y: number; n: number }[] = [];
  const hold = (c: MacroCoord, need: number): void => {
    const k = cellKey(c.x, c.y);
    const at = Math.min(need, level(c.x, c.y));
    if (at <= (floors.get(k) ?? 0)) return;
    floors.set(k, at);
    if (at >= BASE_SUPPORT.fromLayer) sources.push({ x: c.x, y: c.y, n: at });
  };
  for (const c of cleared) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const n = getCell(state.cells, c.x + dx, c.y + dy)?.terrain;
      if (n?.type === TerrainType.Water && !clearing.has(cellKey(c.x + dx, c.y + dy))) hold(c, n.elevation);
    }
    for (let dy = -HALF_WINDOW; dy <= HALF_WINDOW; dy++) for (let dx = -HALF_WINDOW; dx <= HALF_WINDOW; dx++) {
      const x = c.x + dx, y = c.y + dy;
      if (clearing.has(cellKey(x, y)) || getCell(state.cells, x, y)?.terrain?.type !== TerrainType.Mountain) continue;
      const n = level(x, y);
      if (n >= BASE_SUPPORT.fromLayer) sources.push({ x, y, n });
    }
  }
  while (sources.length > 0) {
    const o = sources.pop()!;
    for (let dy = -HALF_WINDOW; dy <= HALF_WINDOW; dy++) for (let dx = -HALF_WINDOW; dx <= HALF_WINDOW; dx++) {
      const c = clearing.get(cellKey(o.x + dx, o.y + dy));
      if (c) hold(c, o.n - BASE_SUPPORT.reach);
    }
  }
  return floors;
}
