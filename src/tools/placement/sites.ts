/**
 * Sites a placement can take, enumerated over the whole map without changing it: level windows a
 * footprint fits on, legal bridge anchors and validated ramp anchors. The bridge and ramp scans reuse
 * the rule layer's own detectors (`detectBridgeSpan` and the registry's pre-command validation), so a
 * returned site is placeable.
 */
import { placeObjectCommand } from '../../core/model/command-build';
import { TerrainType, type CatalogItem, type GridState, type MacroCoord, type PlacedObject, type StandingSurface } from '../../core/model/types';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { getCell } from '../../core/model/grid-model';
import { groundZone, isBuildableZone, isSandZone } from '../../core/game/zones';
import { getAllItems, getCatalogItem } from '../../state/catalog/catalog';
import { surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { detectBridgeSpan } from '../../core/domain/terrain/bridge-span';
import { objectRect } from '../../state/objects/object-geometry';
import { footprintCells } from '../../core/grid/footprint';
import { findTrait, groundZonesOf, terrainSurfacesOf } from '../../core/model/catalog/traits';
import { cellKey, flatIndex } from '../../core/grid/rect';
import { rectSum, summedArea } from '../../core/grid/summed-area';
import { rimGrassQuarters, rimSandQuarters } from '../../core/model/planet/shore';

/** The top-left corners of every `w` by `h` window of terrain cells that is level at `elevation`, holds no
 *  object but those `ignore` passes, and lies on ground `item` may take (buildable ground when none is named). */
export function levelAnchors(
  state: GridState, opts: { w: number; h: number; elevation: number; item?: CatalogItem; ignore?: (o: PlacedObject) => boolean },
): MacroCoord[] {
  const { w: needW, h: needH, elevation, item } = opts;
  const { width, height } = state.template;
  const zones = item ? groundZonesOf(item) : { onGrass: true, onSand: false, acrossBoundary: false };

  const occupied = new Set<string>();
  for (const o of state.objects.values()) {
    if (opts.ignore?.(o)) continue;
    const r = objectRect(o);
    // footprintCells, not `pos + integer offset`: a half-integer origin (a halfStep ramp/bridge)
    // would add a fractional key ("4.5,4") the integer probe below never matches, and a deck's
    // own cells would read as flat and unoccupied.
    for (const { x, y } of footprintCells(r.x, r.y, r.w, r.h)) occupied.add(cellKey(x, y));
  }
  // Level at `elevation` on one surface the item may stand on: ground, or water at that layer.
  const levelOn = (surface: StandingSurface) => (x: number, y: number): boolean => {
    const cell = state.cells[y]?.[x];
    if (!cell || occupied.has(cellKey(x, y))) return false;
    const tr = cell.terrain;
    if (tr?.patchOnly) return false;
    if (surface === 'water') return tr?.type === TerrainType.Water && tr.elevation === elevation;
    if (tr?.type === TerrainType.Water) return false;
    return (tr?.elevation ?? 0) === elevation && (elevation === 0 || tr?.type === TerrainType.Mountain);
  };
  const onGrass = (x: number, y: number): boolean => zones.onGrass && isBuildableZone(state.cells[y]![x]!.zone);
  const sandAt = (x: number, y: number): boolean => { const c = getCell(state.cells, x, y); return c != null && isSandZone(groundZone(c)); };
  const onSand = (x: number, y: number): boolean => zones.onSand && sandAt(x, y);
  // An item that may cross from grass to sand also takes a rim cell whose every quarter is grass or sand.
  const zoneAt = (x: number, y: number) => getCell(state.cells, x, y)?.zone;
  const onRim = (x: number, y: number): boolean =>
    (rimGrassQuarters(zoneAt, x, y) | rimSandQuarters(zoneAt, sandAt, x, y)) === 0b1111;
  // A summed-area table over each surface's and ground's ok-grid, so a window is four reads. A window is
  // whole on one surface and one ground, or on either ground where the item may cross the boundary.
  const sums = (level: (x: number, y: number) => boolean, ok: (x: number, y: number) => boolean): ((x: number, y: number) => boolean) => {
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) mask[flatIndex(x, y, width)] = level(x, y) && ok(x, y) ? 1 : 0;
    }
    const table = summedArea(mask, width, height);
    return (x, y) => rectSum(table, width, { x, y, w: needW, h: needH }) === needW * needH;
  };
  const windows = (item ? terrainSurfacesOf(item) : ['ground' as const]).flatMap((surface) => {
    const level = levelOn(surface);
    return zones.acrossBoundary
      ? [sums(level, (x, y) => onGrass(x, y) || onSand(x, y) || (zones.onGrass && zones.onSand && onRim(x, y)))]
      : [sums(level, onGrass), ...(zones.onSand ? [sums(level, onSand)] : [])];
  });

  const anchors: MacroCoord[] = [];
  for (let y = 0; y + needH <= height; y++) {
    for (let x = 0; x + needW <= width; x++) {
      if (windows.some((full) => full(x, y))) anchors.push({ x, y });
    }
  }
  return anchors;
}

interface BridgeSite { x: number; y: number; rotation: number; spanLength: number; elevation: number }

export function scanBridgeSites(
  state: GridState, bridgeWidth: number, span: { min: number; max: number }, near: MacroCoord, limit: number,
): BridgeSite[] {
  const { min, max } = span;
  const { width, height } = state.template;
  const seen = new Set<string>();
  const sites: BridgeSite[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // detectBridgeSpan anchors on a gap cell (water / void / lower ground) and
      // walks outward for the raised ends — so candidate anchors are exactly the
      // cells that are not plain buildable ground at their surroundings' level.
      // Trying every cell is cheap (early-outs); dedupe by the snapped placement.
      const span = detectBridgeSpan(state, { x, y }, bridgeWidth, min, max);
      if (!span) continue;
      const key = `${span.position.x},${span.position.y},${span.rotation}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // report the anchor (the scanned gap cell): aiming place_object at it
      // reproduces this exact detection; the snapped origin would not re-detect.
      sites.push({ x, y, rotation: span.rotation, spanLength: span.spanLength, elevation: span.elevation });
    }
  }
  sites.sort((a, b) => (Math.abs(a.x - near.x) + Math.abs(a.y - near.y)) - (Math.abs(b.x - near.x) + Math.abs(b.y - near.y)));
  return sites.slice(0, limit);
}

/** Cardinal offsets for the four directions. */
const RAMP_DIRS = [
  { dx: 0, dy: -1 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 }, { dx: 1, dy: 0 },
] as const;

interface RampSite {
  anchor: MacroCoord;
  rampId: string;
  highElev: number;
  lowElev: number;
}

/** The map a ramp scan reads and the rules that judge each candidate, as its caller holds them. */
export interface RampScanSource {
  getState(): GridState;
  getExecutor(): { getRegistry(): Pick<RuleDispatcher, 'validatePreCommand'> };
}

/** Enumerate every cliff-edge cell that a catalog ramp could validly connect, using
 *  pre-command validation (registry.validatePreCommand — read-only, no mutation).
 *
 *  A candidate anchor is a cell whose realSurface elevation is `e` (the high side)
 *  and has a cardinal neighbor whose realSurface is `e - heightDrop.layers` (the low
 *  side). We validate with the registry's pre-command rules so the same placement
 *  constraints the placement ghost uses (flat, zone, etc.) are applied
 *  without touching state. */
export function scanRampSites(deps: RampScanSource, near: MacroCoord, limit: number): RampSite[] {
  const state = deps.getState();
  const exec = deps.getExecutor();
  const reg = exec.getRegistry();
  const { width, height } = state.template;

  // Collect ramp items grouped by their heightDrop.layers value.
  const rampsByDrop = new Map<number, string[]>();
  for (const item of getAllItems()) {
    const trait = findTrait(item, 'heightDrop');
    if (!trait) continue;
    const list = rampsByDrop.get(trait.layers) ?? [];
    list.push(item.id);
    rampsByDrop.set(trait.layers, list);
  }
  if (rampsByDrop.size === 0) return [];

  const seen = new Set<string>();
  const sites: RampSite[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = getCell(state.cells, x, y);
      const anchorElev = surfaceElevation(cell?.terrain);

      for (const { dx, dy } of RAMP_DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const neighborCell = getCell(state.cells, nx, ny);
        const neighborElev = surfaceElevation(neighborCell?.terrain);
        const drop = anchorElev - neighborElev;
        if (drop <= 0) continue; // anchor must be the high side

        const rampIds = rampsByDrop.get(drop);
        if (!rampIds || rampIds.length === 0) continue;

        // Pick the first ramp with this heightDrop to validate with.
        const rampId = rampIds[0]!;
        const item = getCatalogItem(rampId);
        if (!item) continue;

        const siteKey = `${x},${y},${rampId}`;
        if (seen.has(siteKey)) continue;

        // Validate via pre-command rules (non-mutating path — identical to the ghost).
        const candidate: PlacedObject = {
          id: '__ramp_probe__',
          catalogId: rampId,
          position: { x, y },
          rotation: 0,
          elevation: anchorElev,
        };
        const cmd = placeObjectCommand(candidate);
        const errors = reg.validatePreCommand(cmd, state);
        if (errors.length > 0) continue;

        seen.add(siteKey);
        sites.push({ anchor: { x, y }, rampId, highElev: anchorElev, lowElev: neighborElev });
      }
    }
  }

  sites.sort((a, b) =>
    (Math.abs(a.anchor.x - near.x) + Math.abs(a.anchor.y - near.y)) -
    (Math.abs(b.anchor.x - near.x) + Math.abs(b.anchor.y - near.y)),
  );
  return sites.slice(0, limit);
}
