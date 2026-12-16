/**
 * V-WTR-03: Waterfall Adjacent Row Uniformity (post-stroke)
 *
 * For each waterfall face, the row directly in front of (downstream from)
 * the waterfall must have uniform elevation across its full width n.
 * n = width of the waterfall structure including the capping mountains.
 *
 * The adjacent row cells can be mountain or water, but all n cells must be
 * at the exact same elevation. Any height difference is a violation.
 *
 * Example: waterfall `M W M` at layer 3, n=3.
 *   M W M
 *   3 3 3   <- waterfall (layer 3)
 *   2 2 2   <- front row: all same elevation -> Legal
 *
 * Illegal:
 *   M W M
 *   3 3 3   <- waterfall (layer 3)
 *   2 0 2   <- height difference -> Illegal
 */
import { TerrainType, type GridState, type MacroCoord, type ValidationError } from '../../core/model/types';
import { cellElevation, isWaterAtElev, traceToMountain } from '../../core/domain/terrain/waterfall-geometry';
import { DIRECTIONS, DIR_OFFSETS, PERP_DIRS, type Direction } from '../../core/grid/directions';
import { TERRAIN_GRID } from '../../core/game/profile';
import { evidenceOn } from '../../core/grid/grids';
import { definePostRule, type Fail } from '../define';

/** The waterfall strip through (x, y) along `perpDir`'s axis, in order: the capping mountain at one
 *  end, the water at `elev` between, and the capping mountain at the other end. */
function fullStrip(state: GridState, x: number, y: number, elev: number, perpDir: Direction): MacroCoord[] {
  const { dx, dy } = DIR_OFFSETS[perpDir];
  // Both ends are walked from (x, y) itself, which a patch-only water cell (its support a tier
  // lower) starts but would stop a walk from the other end, so the strip always contains it.
  let sx = x, sy = y;
  while (isWaterAtElev(state, sx + dx, sy + dy, elev)) { sx += dx; sy += dy; }
  let ex = x, ey = y;
  while (isWaterAtElev(state, ex - dx, ey - dy, elev)) { ex -= dx; ey -= dy; }
  const cells: MacroCoord[] = [{ x: sx + dx, y: sy + dy }];
  for (let cx = sx, cy = sy; ; cx -= dx, cy -= dy) {
    cells.push({ x: cx, y: cy });
    if (cx === ex && cy === ey) break;
  }
  cells.push({ x: ex - dx, y: ey - dy });
  return cells;
}

/** The cells of the row one step along `flowDir` from `strip` that do not stand at the row's first
 *  cell's elevation, one error each, in the strip's order. */
function rowErrors(state: GridState, strip: readonly MacroCoord[], flowDir: Direction, fail: Fail): ValidationError[] {
  const { width, height } = state.template;
  const { dx, dy } = DIR_OFFSETS[flowDir];
  // Off the map reads as -1, so an edge-adjacent row can never pass as uniform with real terrain.
  const elevs = strip.map((cell) => {
    const ax = cell.x + dx, ay = cell.y + dy;
    return ax < 0 || ax >= width || ay < 0 || ay >= height ? -1 : cellElevation(state, ax, ay);
  });
  const errors: ValidationError[] = [];
  strip.forEach((cell, i) => {
    if (elevs[i] === elevs[0]) return;
    errors.push(fail('error.waterfall_adjacent_not_uniform', evidenceOn(TERRAIN_GRID, [{ x: cell.x + dx, y: cell.y + dy }])));
  });
  return errors;
}

/** The level of the water at (x, y); null for a cell that holds none. */
function waterLevel(state: GridState, x: number, y: number): number | null {
  const terrain = state.cells[y]?.[x]?.terrain;
  return terrain && terrain.type === TerrainType.Water ? terrain.elevation : null;
}

/** The capped waterfall face the water at (x, y), standing at `elev`, pours over along `flowDir`: its
 *  strip and the key the strip's first cell and the flow give it; null where there is no drop or no cap. */
function faceAt(state: GridState, x: number, y: number, elev: number, flowDir: Direction): { key: string; strip: MacroCoord[] } | null {
  const { dx, dy } = DIR_OFFSETS[flowDir];
  if (cellElevation(state, x + dx, y + dy) >= elev) return null;
  const [perpA, perpB] = PERP_DIRS[flowDir];
  if (!traceToMountain(state, x, y, elev, DIR_OFFSETS[perpA]) || !traceToMountain(state, x, y, elev, DIR_OFFSETS[perpB])) return null;
  const strip = fullStrip(state, x, y, elev, perpA);
  return { key: `${strip[0]!.x},${strip[0]!.y},${flowDir}`, strip };
}

/** The capped waterfall faces the water at (x, y) pours over: each face's strip and the row in front of
 *  it, which this rule holds to one elevation. None for a cell without water. */
export function waterfallFronts(state: GridState, x: number, y: number): MacroCoord[][] {
  const elev = waterLevel(state, x, y);
  if (elev === null) return [];
  return DIRECTIONS.flatMap((flowDir) => {
    const face = faceAt(state, x, y, elev, flowDir);
    const { dx, dy } = DIR_OFFSETS[flowDir];
    return face ? [face.strip.map((c) => ({ x: c.x + dx, y: c.y + dy }))] : [];
  });
}

export const waterfallAdjacentUniformityRule = definePostRule({
  id: 'V-WTR-03',
  description: 'The row directly below a waterfall lip must all be one elevation across the full width of the fall, its capping mountains included.',

  validate(state, opts, fail) {
    const { width, height } = state.template;
    const errors: ValidationError[] = [];
    const processedFaces = new Set<string>();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const elev = waterLevel(state, x, y);
        if (elev === null) continue;
        for (const flowDir of DIRECTIONS) {
          const face = faceAt(state, x, y, elev, flowDir);
          if (!face || processedFaces.has(face.key)) continue;
          processedFaces.add(face.key);
          errors.push(...rowErrors(state, face.strip, flowDir, fail));
          if (opts?.firstOnly && errors.length > 0) return errors;
        }
      }
    }
    return errors;
  },

  // A face reads its strip's line and the line one step along its flow, so an edit reaches, for each
  // flow, the water in the edited cell's line across that flow and in the line one step against it.
  follow(state, fail) {
    const { width, height } = state.template;
    // Each water cell's faces by cell and flow, in the order a whole scan meets them.
    const faces = new Map<number, { key: string; errors: ValidationError[] }>();
    const judge = (s: GridState, x: number, y: number, d: number): void => {
      const at = (y * width + x) * DIRECTIONS.length + d;
      const elev = waterLevel(s, x, y);
      const face = elev === null ? null : faceAt(s, x, y, elev, DIRECTIONS[d]!);
      if (face) faces.set(at, { key: face.key, errors: rowErrors(s, face.strip, DIRECTIONS[d]!, fail) });
      else if (faces.size > 0) faces.delete(at);
    };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (waterLevel(state, x, y) === null) continue;
        for (let d = 0; d < DIRECTIONS.length; d++) judge(state, x, y, d);
      }
    }
    const errors = (): ValidationError[] => {
      const seen = new Set<string>();
      const out: ValidationError[] = [];
      for (const at of [...faces.keys()].sort((a, b) => a - b)) {
        const face = faces.get(at)!;
        if (seen.has(face.key)) continue;
        seen.add(face.key);
        out.push(...face.errors);
      }
      return out;
    };
    return {
      errors,
      after(next, changed) {
        DIRECTIONS.forEach((flowDir, d) => {
          const { dx, dy } = DIR_OFFSETS[flowDir];
          const lines = new Set<number>();
          for (const c of changed) for (const line of dy !== 0 ? [c.y, c.y - dy] : [c.x, c.x - dx]) lines.add(line);
          for (const line of lines) {
            if (line < 0 || line >= (dy !== 0 ? height : width)) continue;
            if (dy !== 0) for (let x = 0; x < width; x++) judge(next, x, line, d);
            else for (let y = 0; y < height; y++) judge(next, line, y, d);
          }
        });
        return errors();
      },
    };
  },
});
