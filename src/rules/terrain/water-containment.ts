/**
 * V-WTR-02: Water Containment (post-stroke)
 *
 * Every water cell must be contained: for each cardinal direction where the
 * neighbor has lower elevation (a "face"), the perpendicular axis must have
 * mountain caps on both ends. Trace through same-elevation water cells until
 * hitting a non-water cell; that cell must be mountain at exactly the water elevation.
 * An elevated single-water-cell span with a back wall also needs both rear corners
 * to be same-height mountains.
 *
 * Out-of-bounds neighbors count as lower elevation (water at map edge is uncapped).
 * Rivers (elevation 0) and waterfalls (elevation > 0) follow the same rule.
 *
 * Reports one error per violating water cell, not per face.
 */
import { TerrainType, type GridState, type ValidationError } from '../../core/model/types';
import { getCell } from '../../core/model/grid-model';
import { surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { hasWaterfallFrame } from '../../core/domain/terrain/waterfall-geometry';
import { DIRECTIONS, DIR_OFFSETS, NEIGHBORS8 } from '../../core/grid/directions';
import { TERRAIN_GRID } from '../../core/game/profile';
import { evidenceOn } from '../../core/grid/grids';
import { definePostRule } from '../define';

/** Whether the water at (x, y) has a face it is not capped along; false for a cell that holds no water. */
function uncapped(state: GridState, x: number, y: number): boolean {
  const terrain = state.cells[y]?.[x]?.terrain;
  if (!terrain || terrain.type !== TerrainType.Water) return false;
  const elev = terrain.elevation;
  for (const dir of DIRECTIONS) {
    const { dx, dy } = DIR_OFFSETS[dir];
    const neighborCell = getCell(state.cells, x + dx, y + dy);
    // Off the map reads as -1, lower than any water, and water at the map's edge is never capped.
    const neighborElev = neighborCell ? surfaceElevation(neighborCell.terrain) : -1;
    if (neighborElev >= elev) continue;
    if (!neighborCell) return true;
    if (!hasWaterfallFrame(state, x, y, elev, dir)) return true;
  }
  return false;
}

export const waterContainmentRule = definePostRule({
  id: 'V-WTR-02',
  description: 'Every water cell with a lower neighbor must be capped by mountains at exactly the water elevation on both perpendicular ends. A one-water-cell waterfall with a back wall also requires same-height mountains at both rear corners. Painting above a cap uncaps it and the stroke is rolled back.',

  validate(state, opts, fail) {
    const { width, height } = state.template;
    const errors: ValidationError[] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!uncapped(state, x, y)) continue;
        errors.push(fail('error.water_uncapped', evidenceOn(TERRAIN_GRID, [{ x, y }])));
        if (opts?.firstOnly) return errors;
      }
    }
    return errors;
  },

  // A verdict reads the water's row and column up to its caps. It can also read a diagonal rear
  // corner of a one-water-cell span, so recheck water diagonally adjacent to each edit.
  follow(state, fail) {
    const { width, height } = state.template;
    const held = new Map<number, ValidationError>();
    const judge = (s: GridState, x: number, y: number): void => {
      const i = y * width + x;
      if (!uncapped(s, x, y)) { if (held.size > 0) held.delete(i); }
      else if (!held.has(i)) held.set(i, fail('error.water_uncapped', evidenceOn(TERRAIN_GRID, [{ x, y }])));
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) judge(state, x, y);
    const errors = (): ValidationError[] => [...held.keys()].sort((a, b) => a - b).map((i) => held.get(i)!);
    return {
      errors,
      after(next, changed) {
        const rows = new Set<number>(), cols = new Set<number>();
        for (const c of changed) {
          if (c.x < 0 || c.y < 0 || c.x >= width || c.y >= height) continue;
          rows.add(c.y);
          cols.add(c.x);
          for (const [dx, dy] of NEIGHBORS8) {
            if (dx === 0 || dy === 0) continue;
            const x = c.x + dx, y = c.y + dy;
            if (x >= 0 && x < width && y >= 0 && y < height) judge(next, x, y);
          }
        }
        for (const y of rows) for (let x = 0; x < width; x++) judge(next, x, y);
        for (const x of cols) for (let y = 0; y < height; y++) judge(next, x, y);
        return errors();
      },
    };
  },
});
