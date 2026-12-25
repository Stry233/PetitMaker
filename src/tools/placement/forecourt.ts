/**
 * The forecourt automatic builders keep before a house's door, which the rules do not ask of a
 * placement: level, dry ground of the house's own layer along its whole door side. A builder seats
 * a house only where its forecourt holds (`object.ts:tryPlace`), a terrain planner keeps a standing
 * house's forecourt as it is, and a generator's terrain edit that would break one is refused before
 * it reaches the rules (`keepingForecourts`), so generated output keeps its layout while a hand
 * placement or edit follows the rules alone.
 */
import {
  CommandType,
  TerrainType,
  type CatalogItem,
  type Command,
  type EraseTerrainCommand,
  type GridState,
  type MacroCell,
  type MacroCoord,
  type PaintTerrainCommand,
  type PlacedObject,
  type Rotation,
  type ValidationResult,
} from '../../core/model/types';
import { clearsTerrain, createDefaultTerrainCell, getCell } from '../../core/model/grid-model';
import { cellKey, type Rect } from '../../core/grid/rect';
import { footprintCells, terrainCellsUnder } from '../../core/grid/footprint';
import { realSurface } from '../../core/domain/terrain/terrain-surface';
import { groundZone, isLandZone } from '../../core/game/zones';
import { GENERATION_STYLE } from '../../config/generation-style';
import { getCatalogItem } from '../../state/catalog/catalog';
import { doorOf, hasGate, objectElevation, objectRect } from '../../state/objects/object-geometry';
import { entriesNear, getObjectIndex } from '../../state/objects/object-index';

/**
 * How deep a forecourt runs out from the door side, in cells: land at the house's layer for
 * `level` before any drop below it (the sea and the map edge count as drops), and neither higher
 * ground nor water nearer than `open`.
 */
export const FORECOURT = GENERATION_STYLE.buildingRoom.forecourt;

/** The forecourt on the object grid: the whole footprint side that carries the door, and `depth`
 *  out from it. `r` is the turned footprint. */
export function forecourtRect(r: Rect, rotation: Rotation, depth: number): Rect {
  const { facing } = doorOf(r, rotation);
  if (facing.x !== 0) return { x: facing.x > 0 ? r.x + r.w : r.x - depth, y: r.y, w: depth, h: r.h };
  return { x: r.x, y: facing.y > 0 ? r.y + r.h : r.y - depth, w: r.w, h: depth };
}

/** The terrain cells of a house's forecourt, to the deeper of its two depths; empty for an object
 *  without a door. A terrain planner keeps them as they are. */
export function forecourtTerrain(obj: PlacedObject, item = getCatalogItem(obj.catalogId)): MacroCoord[] {
  if (!item || !hasGate(item)) return [];
  return terrainCellsUnder(forecourtRect(objectRect(obj, item), obj.rotation, Math.max(FORECOURT.level, FORECOURT.open)));
}

/** A map cell by its index, or null off the map. */
type CellAt = (x: number, y: number) => MacroCell | null;

/** Whether the forecourt of a house at `rect`, turned `rotation` and standing at `level`, holds on
 *  the map `cellAt` reads. */
function forecourtHolds(cellAt: CellAt, rect: Rect, rotation: Rotation, level: number): boolean {
  const near = forecourtRect(rect, rotation, FORECOURT.level);
  for (const c of footprintCells(near.x, near.y, near.w, near.h)) {
    const cell = cellAt(c.x, c.y);
    if (!cell || !isLandZone(groundZone(cell))) return false;
  }
  // The map's edge is the placement cells' to report: a terrain cell past it only half overlaps
  // the strip, over ground the map does not hold.
  for (const c of terrainCellsUnder(near)) {
    const cell = cellAt(c.x, c.y);
    if (cell && (realSurface(cell.terrain)?.elevation ?? 0) < level) return false;
  }
  for (const c of terrainCellsUnder(forecourtRect(rect, rotation, FORECOURT.open))) {
    const surface = realSurface(cellAt(c.x, c.y)?.terrain);
    if (surface?.type === TerrainType.Water || (surface?.elevation ?? 0) > level) return false;
  }
  return true;
}

/** Whether `obj` is a house that would stand on `state` without its forecourt; false for an object
 *  without a door. */
export function lacksForecourt(state: GridState, obj: PlacedObject, item: CatalogItem): boolean {
  if (!hasGate(item)) return false;
  return !forecourtHolds((x, y) => getCell(state.cells, x, y), objectRect(obj, item), obj.rotation, objectElevation(state, obj));
}

/** The map as it reads once `cmd` has applied, for the cells it names. */
function afterTerrain(state: GridState, cmd: PaintTerrainCommand | EraseTerrainCommand): CellAt {
  const touched = new Set(cmd.cells.map((c) => cellKey(c.x, c.y)));
  const terrain = cmd.type === CommandType.EraseTerrain || clearsTerrain(cmd) ? null : createDefaultTerrainCell(cmd.terrainType, cmd.elevation);
  return (x, y) => {
    const cell = getCell(state.cells, x, y);
    if (!cell || !touched.has(cellKey(x, y))) return cell;
    return cmd.ground === undefined ? { ...cell, terrain } : { zone: cmd.ground, terrain };
  };
}

/** How far past a footprint a forecourt reaches, in whole cells, with the half-cell terrain offset. */
const REACH = Math.ceil(Math.max(FORECOURT.level, FORECOURT.open)) + 1;

/** Whether the terrain or ground edit `cmd` would take the forecourt of a house standing near its
 *  cells away. A house that stands without one, as the rules allow by hand, has none to keep. */
function breaksForecourt(state: GridState, cmd: PaintTerrainCommand | EraseTerrainCommand): boolean {
  if (cmd.cells.length === 0) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cmd.cells) {
    x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y);
  }
  const near = entriesNear(getObjectIndex(state), { x: x0 - REACH, y: y0 - REACH, w: x1 - x0 + 2 * REACH + 1, h: y1 - y0 + 2 * REACH + 1 });
  const now: CellAt = (x, y) => getCell(state.cells, x, y);
  const after = afterTerrain(state, cmd);
  return near.some((e) => {
    if (!e.item || !hasGate(e.item)) return false;
    const rect = objectRect(e.obj, e.item), level = objectElevation(state, e.obj);
    return !forecourtHolds(after, rect, e.obj.rotation, level) && forecourtHolds(now, rect, e.obj.rotation, level);
  });
}

/** A command sink that keeps forecourts: a terrain or ground edit that would take a standing house's
 *  away is refused here, with no rule's error, and every other command goes to `execute`. */
export function keepingForecourts(state: GridState, execute: (cmd: Command) => ValidationResult): (cmd: Command) => ValidationResult {
  return (cmd) => ((cmd.type === CommandType.PaintTerrain || cmd.type === CommandType.EraseTerrain) && breaksForecourt(state, cmd)
    ? { success: false, errors: [] }
    : execute(cmd));
}
