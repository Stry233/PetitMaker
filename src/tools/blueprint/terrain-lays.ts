/*
 * A blueprint body's terrain judged cell by cell against the map it lands on: the base it lands at, the
 * ground that may take terrain, and each cell's verdict (laid from where, kept, or skipped).
 */
import { ELEVATION_MAX } from '../../core/game/profile';
import { NEIGHBORS4 } from '../../core/grid/directions';
import { footprintTerrain, terrainCellsUnder } from '../../core/grid/footprint';
import { cellKey, rectContains, type Rect } from '../../core/grid/rect';
import { terrainCellAt } from '../../core/grid/grid-convert';
import { isSquareCorners, sameCorners } from '../../core/model/corners';
import { buildableAt, getCell } from '../../core/model/grid-model';
import { isRamp, rampDropLayers } from '../../core/model/catalog/traits';
import { TerrainType, type CatalogItem, type Corners, type GridState, type MacroCoord, type TerrainCell } from '../../core/model/types';
import { isIsletCell, type BlueprintBody, type BlueprintCell, type BlueprintObject } from '../../core/model/blueprint';
import { structuralTop, surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { objectBlocksTerrainCell } from '../../rules/placement/object-blocks-terrain';
import { paintBleedsOffBuildable } from '../../rules/ground/zone-restriction';
import { getCatalogItem } from '../../state/catalog/catalog';
import { getObjectIndex, type ObjectIndex } from '../../state/objects/object-index';
import { objectRect, snapsOwnPlacement } from '../../state/objects/object-geometry';
import { carriedMass } from '../generation/terrain-plan';

/** The surface elevation most of the map's terrain cells in `area` stand at, the lower on a tie;
 *  0 when `area` lies off the map. A body with land in water stands level with the water under it. */
function baseOf(state: GridState, area: Rect, body: BlueprintBody): number {
  const wet = (x: number, y: number): boolean => isIsletCell(body.cells[(y - area.y) * area.w + (x - area.x)])
    && getCell(state.cells, x, y)?.terrain?.type === TerrainType.Water;
  return (body.cells.some(isIsletCell) ? commonHeight(state, area, wet) : null) ?? commonHeight(state, area, () => true) ?? 0;
}

/** The surface elevation most of the cells `counted` in `area` stand at, the lower on a tie; null when none is. */
function commonHeight(state: GridState, area: Rect, counted: (x: number, y: number) => boolean): number | null {
  const counts = new Map<number, number>();
  for (let y = area.y; y < area.y + area.h; y++) {
    for (let x = area.x; x < area.x + area.w; x++) {
      const cell = getCell(state.cells, x, y);
      if (!cell || !counted(x, y)) continue;
      const e = surfaceElevation(cell.terrain);
      counts.set(e, (counts.get(e) ?? 0) + 1);
    }
  }
  let base: number | null = null, most = 0;
  for (const [e, n] of counts) if (base === null || n > most || (n === most && e < base)) { base = e; most = n; }
  return base;
}

/** Whether the terrain cell at (x, y) may have terrain built on it: it lies in the buildable zone
 *  with no bleed off it, no object, a coating included, rests on it, and neither it nor a neighbour
 *  holds an edge cut. A commit reconciles the cuts around every changed cell
 *  (`edge-cut/cut-reconcile.ts`), so new mass beside a cut could square or drop it; a cell with no
 *  cut around it leaves every existing cut out of that repair's reach. */
function groundTakes(state: GridState, index: ObjectIndex, x: number, y: number): boolean {
  return buildableAt(state, x, y)
    && !paintBleedsOffBuildable(state, { x, y }) && !objectBlocksTerrainCell(index, x, y, false)
    && !aroundCell(x, y).some((c) => isCut(getCell(state.cells, c.x, c.y)?.terrain));
}

/** Whether `t` carries an edge cut: a cut corner, a fillet or a ground islet's rounding. */
function isCut(t: { corners?: Corners; patchOnly?: boolean } | null | undefined): boolean {
  return !!t && (!!t.patchOnly || (!!t.corners && !isSquareCorners(t.corners)));
}

/** The four cells beside `c`. */
export const beside = (c: MacroCoord): MacroCoord[] => NEIGHBORS4.map(([dx, dy]) => ({ x: c.x + dx, y: c.y + dy }));

/** (x, y) and its eight neighbours. */
export function aroundCell(x: number, y: number): MacroCoord[] {
  const out: MacroCoord[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push({ x: x + dx, y: y + dy });
  return out;
}

/** One body cell as it would land: where, the terrain that lands at absolute heights, and what
 *  happens to its target: `lay` builds the column from `from` up, `kept` already holds it, `blocked`
 *  is skipped. `footing` marks ground the body leaves alone but fills up to the base, for an object
 *  standing there or, as `rim`, for the body's terrain beside it; `short` marks a cell that lands
 *  lower than the body asks, or not at all, so that the rest of the body stands (`settle`). `islet`
 *  marks what lands on standing water: `land` takes its place, `cut` only rounds it. */
export interface Lay {
  readonly at: MacroCoord; readonly t: TerrainCell; readonly verdict: 'lay' | 'kept' | 'blocked'; readonly from: number; readonly footing: boolean;
  readonly rim?: boolean; readonly short?: boolean; readonly islet?: 'land' | 'cut';
}

/** Whether the ghost marks `l` and the placement counts it as skipped. */
export const skipped = (l: Lay): boolean => l.verdict === 'blocked' || !!l.short;

/** The terrain `t` stands as once laid, within the map's top layer. */
export const landing = (t: TerrainCell): TerrainCell => ({ ...t, elevation: Math.min(ELEVATION_MAX, t.elevation) });

function absolute(c: BlueprintCell, base: number): TerrainCell {
  if (isIsletCell(c)) {
    const corners = c.corners && !isSquareCorners(c.corners) ? { corners: c.corners } : null;
    if (c.patchOnly) return { type: TerrainType.Water, elevation: base, ...corners };
    // Ground at the lowest layer holds no terrain; higher, it is the block the water stood in.
    return { type: base < 1 ? TerrainType.None : TerrainType.Mountain, elevation: base, ...corners };
  }
  return {
    type: c.type,
    elevation: base + c.rise,
    ...(c.corners ? { corners: c.corners } : null),
    ...(c.patchOnly ? { patchOnly: true } : null),
    ...(c.patchBase !== undefined ? { patchBase: base + c.patchBase } : null),
  };
}

/** The height a body's object stands on across its footprint, as a rise, or null for a bridge,
 *  whose span needs no ground under it: a ramp stands its drop below its high end. */
function footingRise(o: BlueprintObject, item: CatalogItem | undefined): number | null {
  if (!item) return null;
  if (isRamp(item)) return o.rise - rampDropLayers(item);
  return snapsOwnPlacement(item) ? null : o.rise;
}

/**
 * `body` with every object that stands on the ground at the rise of the body's ground under its
 * anchor, read as `state/objects/object-geometry.ts:surfaceElevationAt` reads a map's, a null cell being the
 * body's lowest ground: like a map object's elevation, the rise a file writes for one is a cache of
 * that ground, and a placement lays the object only at the height it names (`landsAsPlanned`). A
 * bridge, a ramp and an item this build lacks keep the rise written, which no cell under them holds.
 */
export function standingRises(body: BlueprintBody): BlueprintBody {
  const side = body.w + 1;
  let changed = false;
  const objects = body.objects.map((o) => {
    const item = getCatalogItem(o.catalogId);
    if (!item || snapsOwnPlacement(item)) return o;
    const c = terrainCellAt(o.x, o.y);
    if (c.x < 0 || c.y < 0 || c.x > body.w || c.y > body.h) return o;
    const cell = body.cells[c.y * side + c.x];
    const rise = cell ? surfaceElevation(absolute(cell, 0)) : 0;
    if (rise === o.rise) return o;
    changed = true;
    return { ...o, rise };
  });
  return changed ? { ...body, objects } : body;
}

/** The terrain cells, keyed, that the body leaves as ground but one of its objects stands on there,
 *  so a lower target is filled up to the base. */
function footings(body: BlueprintBody, at: MacroCoord): Set<string> {
  const out = new Set<string>();
  for (const o of body.objects) {
    const item = getCatalogItem(o.catalogId);
    if (footingRise(o, item) !== 0) continue;
    const r = objectRect({ id: '', catalogId: o.catalogId, position: { x: at.x + o.x, y: at.y + o.y }, rotation: o.rotation, elevation: 0 }, item);
    for (const c of terrainCellsUnder(r)) out.add(cellKey(c.x, c.y));
  }
  return out;
}

/** The verdict for laying `t` on the target at (x, y): what already holds it is kept; a column is
 *  built only up from bare ground or an uncut mountain lower than `t`, on a cell `groundTakes`,
 *  water's as mountain's, its top block the water; water turns an uncut mountain whose top is the
 *  water's own height into water, as the game converts a block (`rules/terrain/base-support.ts`); anything
 *  else, a higher cell or other water included, is skipped. */
export function judge(state: GridState, index: ObjectIndex, x: number, y: number, t: TerrainCell): { verdict: Lay['verdict']; from: number } {
  const now = getCell(state.cells, x, y)?.terrain ?? null;
  if (holds(now, t)) return { verdict: 'kept', from: 0 };
  const top = Math.min(ELEVATION_MAX, carriedMass(t));
  const blocked = { verdict: 'blocked', from: 0 } as const;
  if (t.type === TerrainType.Water && now?.type === TerrainType.Mountain && !isCut(now)) {
    // An existing block at the water's own height converts only whole: no fillet is cut into it.
    const lays = now.elevation < top || (now.elevation === top && !t.patchOnly);
    return lays && groundTakes(state, index, x, y) ? { verdict: 'lay', from: Math.min(top, now.elevation + 1) } : blocked;
  }
  if (t.type !== TerrainType.Mountain || top < 1) {
    return !now && groundTakes(state, index, x, y) ? { verdict: 'lay', from: t.type === TerrainType.Mountain ? 1 : 0 } : blocked;
  }
  if (now && (now.type !== TerrainType.Mountain || isCut(now))) return blocked;
  const from = (now?.elevation ?? 0) + 1;
  return from <= top && groundTakes(state, index, x, y) ? { verdict: 'lay', from } : blocked;
}

/** The lay of an islet cell at (x, y), null where a cut finds no water to round: uncut water at the base takes it, ground
 *  at the base already is it, anything else is skipped. Bare ground beside the body's own water
 *  (`pond`) takes the cuts its shore has there. */
function isletLay(state: GridState, index: ObjectIndex, at: MacroCoord, c: BlueprintCell, { base, pond }: { base: number; pond: boolean }): Lay | null {
  const { x, y } = at;
  const now = getCell(state.cells, x, y)?.terrain ?? null;
  const islet = c.patchOnly ? 'cut' : 'land';
  const lay = (verdict: Lay['verdict']): Lay => ({ at, t: absolute(c, base), verdict, from: base, footing: false, islet });
  if (now?.type === TerrainType.Water) {
    return lay(now.elevation === base && !isCut(now) && groundTakes(state, index, x, y) ? 'lay' : 'blocked');
  }
  if (islet === 'cut') return null;
  if (pond && c.corners && base === 0 && !now && groundTakes(state, index, x, y)) return lay('lay');
  return lay(buildableAt(state, x, y) && surfaceElevation(now) === base ? 'kept' : 'blocked');
}

/** Whether the map holds what `l` laid. An islet's land holds however much of its shore the water let it round. */
export function landed(state: GridState, l: Lay): boolean {
  const now = getCell(state.cells, l.at.x, l.at.y)?.terrain;
  if (l.islet !== 'land') return holds(now, l.t);
  return l.t.type === TerrainType.None ? !now || now.type === TerrainType.None : holds(now, { type: l.t.type, elevation: l.t.elevation });
}

/** Each body cell judged on its own against the map (`judge`), before `settle` weighs them together. */
export function terrainLays(state: GridState, body: BlueprintBody, at: MacroCoord): { lays: Lay[]; base: number; area: Rect } {
  const area = footprintTerrain({ x: at.x, y: at.y, w: body.w, h: body.h });
  const base = baseOf(state, area, body);
  const footed = base > 0 ? footings(body, at) : new Set<string>();
  const index = getObjectIndex(state);
  const lays: Lay[] = [];
  body.cells.forEach((c, k) => {
    const x = area.x + (k % area.w), y = area.y + Math.floor(k / area.w);
    if (c && isIsletCell(c)) {
      const pond = beside({ x, y }).some((n) => rectContains(area, n.x, n.y)
        && body.cells[(n.y - area.y) * area.w + (n.x - area.x)]?.type === TerrainType.Water);
      const l = isletLay(state, index, { x, y }, c, { base, pond });
      if (l) lays.push(l);
      return;
    }
    const t = c ? absolute(c, base) : footed.has(cellKey(x, y)) ? { type: TerrainType.Mountain, elevation: base } : null;
    if (!t) return;
    const j = judge(state, index, x, y, t);
    // Layers past the map's top layer are left out, so such a column lands short of the body.
    lays.push({ at: { x, y }, t, ...j, footing: !c, ...(j.verdict === 'lay' && t.elevation > ELEVATION_MAX ? { short: true } : null) });
  });
  return { lays, base, area };
}

/** Whether `now` holds what `t` lays: the same terrain to the same structural top, and its cuts. */
export function holds(now: TerrainCell | null | undefined, t: TerrainCell): boolean {
  if (!now || now.type !== t.type || !!now.patchOnly !== !!t.patchOnly) return false;
  if (t.type !== TerrainType.None && structuralTop(now) !== structuralTop(t)) return false;
  return !t.corners || (!!now.corners && sameCorners(now.corners, t.corners));
}
