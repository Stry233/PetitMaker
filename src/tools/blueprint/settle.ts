/*
 * The judged cells of a blueprint body weighed together under the post-stroke rules, on a scratch of
 * the map: lowest ground filled where the body's terrain needs it, and what still breaks stepped down.
 */
import { ELEVATION_MAX, TERRAIN_GRID } from '../../core/game/profile';
import { cellKey, type Rect } from '../../core/grid/rect';
import { cloneCell, getCell, mapVersionKey } from '../../core/model/grid-model';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import {
  TerrainType, type GridState, type MacroCell, type MacroCoord, type PostStrokeFollower, type TerrainCell, type ValidationError,
} from '../../core/model/types';
import type { BlueprintBody } from '../../core/model/blueprint';
import { getObjectIndex } from '../../state/objects/object-index';
import type { PasteDoor } from '../objects/arrangement';
import { carriedMass } from '../generation/terrain-plan';
import { aroundCell, beside, judge, landing, skipped, terrainLays, type Lay } from './terrain-lays';

/** One post-stroke violation as a comparable value: which rule, over which cells. */
const signatures = new WeakMap<ValidationError, string>();
function signature(v: ValidationError): string {
  let s = signatures.get(v);
  if (s === undefined) {
    s = `${v.ruleId}:${v.grid}:${v.cells.map((c) => cellKey(c.x, c.y)).join('|')}`;
    signatures.set(v, s);
  }
  return s;
}

/** The post-stroke violations each map already holds under each rule set, by `signature`, while the
 *  map stands at the version (`mapVersionKey`) they were worked out at: a ghost weighs its lay
 *  against them on every pointer move over a map that has not changed. */
const heldViolations = new WeakMap<RuleDispatcher, WeakMap<GridState, { key: string; signatures: ReadonlySet<string> }>>();

function violationsHeld(registry: RuleDispatcher, state: GridState): ReadonlySet<string> {
  let byMap = heldViolations.get(registry);
  if (!byMap) { byMap = new WeakMap(); heldViolations.set(registry, byMap); }
  const key = mapVersionKey(state);
  const hit = byMap.get(state);
  if (hit && hit.key === key) return hit.signatures;
  const signatures = new Set(registry.validatePostStroke(state).map(signature));
  byMap.set(state, { key, signatures });
  return signatures;
}

/** The cells around `e` whose terrain bears on a violation found there: its eight neighbours, and,
 *  where `e` holds water, every cell beside the water standing level with it that `e` reaches, since
 *  the containment rule traces a waterfall's caps along that water. */
function bearingOn(state: GridState, e: MacroCoord): MacroCoord[] {
  const out = aroundCell(e.x, e.y);
  const t = getCell(state.cells, e.x, e.y)?.terrain;
  if (t?.type !== TerrainType.Water) return out;
  const seen = new Set([cellKey(e.x, e.y)]);
  const queue = [e];
  while (queue.length > 0) {
    const c = queue.pop()!;
    for (const n of beside(c)) {
      const k = cellKey(n.x, n.y);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(n);
      const nt = getCell(state.cells, n.x, n.y)?.terrain;
      if (nt?.type === TerrainType.Water && nt.elevation === t.elevation) queue.push(n);
    }
  }
  return out;
}

/** The water among `lays` when any is, else all of them: water giving way to its block keeps the
 *  column's mass and caps the water beside it, so it is tried before any block is lowered. */
function waterFirst(lays: Lay[]): Lay[] {
  const water = lays.filter((l) => l.t.type === TerrainType.Water);
  return water.length > 0 ? water : lays;
}

/**
 * `planned` weighed together under the post-stroke rules, on a scratch of the map with every column
 * built, against what the map already breaks; the preview and the placement both lay
 * what this returns. The body's lowest ground beside its water, and beside anything that breaks, is
 * filled up to the base where it is lower, as under the body's objects; while anything new still
 * breaks, the laid cells that break or bear on it, water before blocks and those nearest a skipped
 * cell first, give way a step at a time: water to the block at its own height, a block to one layer
 * lower, a fill to nothing. Each step only lowers what would be laid, down to what the map holds,
 * which breaks nothing new, so the weighing ends.
 */
export function settle(door: PasteDoor, body: BlueprintBody, area: Rect, base: number, planned: readonly Lay[]): Lay[] {
  const { state, registry } = door;
  const index = getObjectIndex(state);
  const lays = new Map(planned.map((l) => [cellKey(l.at.x, l.at.y), l]));
  const refused = new Set<string>();
  const changed: MacroCoord[] = [];
  const lowestGround = (x: number, y: number): boolean =>
    x >= area.x && y >= area.y && x < area.x + area.w && y < area.y + area.h && body.cells[(y - area.y) * area.w + (x - area.x)] === null;
  // How many of `lays` are laid, kept as they change: a step asks it instead of counting them all.
  let laying = 0;
  for (const l of lays.values()) if (l.verdict === 'lay') laying++;
  const put = (k: string, l: Lay | null): void => {
    if (lays.get(k)?.verdict === 'lay') laying--;
    if (!l) { lays.delete(k); return; }
    lays.set(k, l);
    if (l.verdict === 'lay') laying++;
  };
  const fill = (cells: readonly MacroCoord[]): boolean => {
    if (base < 1) return false;
    let any = false;
    for (const { x, y } of cells) {
      if (!lowestGround(x, y)) continue;
      const k = cellKey(x, y);
      if (lays.has(k) || refused.has(k)) continue;
      const t: TerrainCell = { type: TerrainType.Mountain, elevation: base };
      const j = judge(state, index, x, y, t);
      if (j.verdict !== 'lay') continue;
      put(k, { at: { x, y }, t, ...j, footing: true, rim: true });
      changed.push({ x, y });
      any = true;
    }
    return any;
  };
  /** The laid cells among `cells`, each once. */
  const laidAt = (cells: readonly MacroCoord[]): Lay[] => {
    const seen = new Set<string>();
    const out: Lay[] = [];
    for (const c of cells) {
      const k = cellKey(c.x, c.y);
      if (seen.has(k)) continue;
      seen.add(k);
      const l = lays.get(k);
      if (l?.verdict === 'lay') out.push(l);
    }
    return out;
  };
  fill(planned.filter((l) => l.t.type === TerrainType.Water && l.verdict === 'lay' && !l.islet).flatMap((l) => beside(l.at)));

  // The scratch's cells are kept from step to step: a step rewrites only those whose lay changed.
  const cells = state.cells.slice();
  const rows = new Map<number, MacroCell[]>();
  const stand = (at: MacroCoord): void => {
    const now = getCell(state.cells, at.x, at.y);
    if (!now) return;
    let row = rows.get(at.y);
    if (!row) { row = cells[at.y]!.slice(); cells[at.y] = row; rows.set(at.y, row); }
    const l = lays.get(cellKey(at.x, at.y));
    if (l?.verdict !== 'lay') { row[at.x] = now; return; }
    const cell = cloneCell(now);
    cell.terrain = l.t.type === TerrainType.None && !l.t.corners ? null : landing(l.t);
    row[at.x] = cell;
  };
  // A skipped cell stays skipped, so the gaps only grow and each cell keeps how near the ones it has met come.
  const gaps = [...lays.values()].filter(skipped).map((l) => l.at);
  const met = new Map<string, { least: number; gaps: number }>();
  const nearestGap = (at: MacroCoord): number => {
    const k = cellKey(at.x, at.y);
    let m = met.get(k);
    if (!m) { m = { least: Infinity, gaps: 0 }; met.set(k, m); }
    for (; m.gaps < gaps.length; m.gaps++) {
      const g = gaps[m.gaps]!;
      m.least = Math.min(m.least, Math.max(Math.abs(g.x - at.x), Math.abs(g.y - at.y)));
    }
    return m.least;
  };

  let already: ReadonlySet<string> | null = null;
  let followed: PostStrokeFollower | null = null;
  let looks = 0;
  for (;;) {
    // Laying no terrain leaves the map's cells as they are, so it breaks nothing the map does not.
    if (laying === 0) break;
    already ??= violationsHeld(registry, state);
    const scratch: GridState = { ...state, cells };
    // Most ghosts settle within two looks, a fill and no more, each reading the whole scratch. One
    // that goes on gives way a cell at a time, and from there follows the rules from the scratch as
    // the step found it, reading only what the step's cells reach.
    let violations: ValidationError[];
    if (looks < 2) {
      for (const at of looks === 0 ? [...lays.values()].filter((l) => l.verdict === 'lay').map((l) => l.at) : changed) stand(at);
      violations = registry.validatePostStroke(scratch);
    } else {
      followed ??= registry.followPostStroke(scratch);
      for (const at of changed) stand(at);
      violations = followed.after(scratch, changed);
    }
    looks++;
    changed.length = 0;
    const held = already;
    const evidence = (held.size === 0 ? violations : violations.filter((v) => !held.has(signature(v))))
      .flatMap((v) => (v.grid === TERRAIN_GRID ? v.cells : []));
    if (evidence.length === 0) break;
    if (fill(evidence.flatMap((e) => aroundCell(e.x, e.y)))) continue;
    let culprits = waterFirst(laidAt(evidence));
    if (culprits.length === 0) culprits = waterFirst(laidAt(evidence.flatMap((e) => bearingOn(scratch, e))));
    if (culprits.length === 0) culprits = [...lays.values()].filter((l) => l.verdict === 'lay');
    if (gaps.length > 0) {
      const away = culprits.map((l) => nearestGap(l.at));
      const nearest = away.reduce((least, d) => Math.min(least, d), Infinity);
      culprits = culprits.filter((_, i) => away[i] === nearest);
    }
    for (const l of culprits) {
      const k = cellKey(l.at.x, l.at.y);
      changed.push(l.at);
      if (l.rim) { put(k, null); refused.add(k); continue; }
      if (!l.short) gaps.push(l.at);
      // Land in water gives the water back whole.
      if (l.islet) { put(k, { ...l, verdict: 'blocked', short: true }); continue; }
      const top = Math.min(ELEVATION_MAX, carriedMass(l.t));
      if (l.t.type === TerrainType.Water && top >= 1) {
        const t: TerrainCell = { type: TerrainType.Mountain, elevation: top };
        put(k, { ...l, t, ...judge(state, index, l.at.x, l.at.y, t), short: true });
      } else if (top - 1 >= Math.max(1, l.from)) {
        put(k, { ...l, t: { type: TerrainType.Mountain, elevation: top - 1 }, short: true });
      } else {
        put(k, { ...l, verdict: 'blocked', short: true });
      }
    }
  }
  return [...lays.values()];
}

/** What `body` lays at `at`, settled: the preview and the placement both lay exactly this. */
export function settledLays(door: PasteDoor, body: BlueprintBody, at: MacroCoord): { lays: Lay[]; base: number } {
  const { lays, base, area } = terrainLays(door.state, body, at);
  return { lays: settle(door, body, area, base, lays), base };
}
