/** The shape read: the stencil's coverage laid as one terrain layer, as object tiles, or as stroke tiles. */
import { placeObjectCommand, removeObjectCommand } from '../../../../core/model/command-build';
import { paintLayer } from '../../terrain-plan';
import { TerrainType } from '../../../../core/model/types';
import type { Command, GridState, MacroCoord, PlacedObject, Rotation, ValidationResult } from '../../../../core/model/types';
import type { Stencil } from '../../recipe';
import { getCell } from '../../../../core/model/grid-model';
import { surfaceElevation } from '../../../../core/domain/terrain/terrain-surface';
import { getAllItems, getCatalogItem } from '../../../../state/catalog/catalog';
import { generateObjectId } from '../../../../core/model/object-id';
import { overlappingCoatings } from '../../../placement/coatings';
import { covered } from '../stencil';
import { pieceSize } from './piece';
import { strokeTilePalette, strokeTileMask } from './line-tiles';
import { coatingLayer } from '../../../../core/model/catalog/traits';
import { BASE_SUPPORT, ELEVATION_MAX } from '../../../../core/game/profile';
import { piece, writable, type StencilPlacement, type StencilResult } from './lay';

/** Whether a cell is ground a glyph could be written on: a surface that is not water.
 *
 *  Water reads as a perfectly good standable tier through the kernel (a lake sits at ground level and
 *  a boat could be on it), and it is not one for this: a letter written over a pond would paint
 *  mountain into the water. So a water cell is never part of the base and never written. */
function standableBase(state: GridState, x: number, y: number): number | null {
  const terrain = getCell(state.cells, x, y)?.terrain;
  if (terrain?.type === TerrainType.Water) return null;
  return surfaceElevation(terrain);
}

/**
 * The tier the figure is written on: the standable surface most of the cells it may write stand at.
 *
 * Read through the silhouette kernel (`realSurface`/`surfaceElevation`), never off `terrain.elevation`
 * — a Γ patch is cosmetic above its own base, and a raw read sees a fillet as a full block.
 *
 * Ties go to the lower tier, so the answer is one function of the map rather than of iteration order.
 * `null` when there is no writable ground under the stencil at all.
 */
function stencilBaseTier(state: GridState, { origin, stencil, allow }: StencilPlacement): number | null {
  const counts = new Map<number, number>();
  for (let y = 0; y < stencil.height; y++) {
    for (let x = 0; x < stencil.width; x++) {
      if (!covered(stencil, x, y)) continue;
      const cx = origin.x + x, cy = origin.y + y;
      if (!writable(state, cx, cy, allow)) continue;
      const tier = standableBase(state, cx, cy);
      if (tier === null) continue;
      counts.set(tier, (counts.get(tier) ?? 0) + 1);
    }
  }
  let best: number | null = null, bestN = 0;
  for (const [tier, n] of counts) {
    if (n > bestN || (n === bestN && best !== null && tier < best)) { best = tier; bestN = n; }
  }
  return best;
}

/** The lowest surface anywhere in the 8-neighbourhood of (x, y), the map's own cells included — what
 *  a layer written here would have to stand over. */
function lowestAround(state: GridState, x: number, y: number): number {
  let low = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const cell = getCell(state.cells, x + dx, y + dy);
      const tier = cell ? surfaceElevation(cell.terrain) : 0;   // off the map reads as the ground
      if (tier < low) low = tier;
    }
  }
  return low === Infinity ? 0 : low;
}

/**
 * The glyph as terrain: every covered cell written as one layer on the region's own surface.
 * Terracing by inset would give a letter a skirt round a taller core, leave thin strokes reading as
 * holes, and paint tier 1 into a plateau; one layer on the measured surface keeps the shape the whole
 * subject. Water sinks at the surface itself, where the surrounding mass is the cap V-WTR-02 wants
 * and open ground has no face at all.
 */
export function layStencilTerrain(
  state: GridState,
  placement: StencilPlacement,
  terrainType: TerrainType,
  executeCommand: (cmd: Command) => ValidationResult,
): StencilResult {
  const { origin, stencil, allow } = placement;
  const base = stencilBaseTier(state, placement);
  if (base === null) return { placed: 0, skipped: 0, offBase: 0, unsupported: 0, atCeiling: 0 };
  const elevation = terrainType === TerrainType.Water ? base : base + 1;

  // What the neighbourhood has to hold up for this layer to survive the commit. V-MTN-03 gives a
  // block `BASE_SUPPORT.reach` layers of grace over its 3x3 and exempts the layers below `fromLayer`;
  // water is asked for a full cap at its own height, so a pool may not overhang anything lower at
  // all. Both rules are post-stroke: a cell laid without this check passes every command and takes
  // the whole run down in the auto-revert.
  const floor = terrainType === TerrainType.Water ? elevation
    : elevation < BASE_SUPPORT.fromLayer ? 0 : elevation - BASE_SUPPORT.reach;

  const cells: MacroCoord[] = [];
  let offBase = 0, unsupported = 0, atCeiling = 0;
  for (let y = 0; y < stencil.height; y++) {
    for (let x = 0; x < stencil.width; x++) {
      if (!covered(stencil, x, y)) continue;
      const coord = { x: origin.x + x, y: origin.y + y };
      if (!writable(state, coord.x, coord.y, allow)) continue;
      if (standableBase(state, coord.x, coord.y) !== base) { offBase++; continue; }
      // The surface is already the tallest the grid has, so the layer above it does not exist. Its
      // own count, or a whole word that lands nowhere is indistinguishable from one with nothing to
      // write — a region on the summit would just come back silently empty.
      if (elevation > ELEVATION_MAX) { atCeiling++; continue; }
      if (lowestAround(state, coord.x, coord.y) < floor) { unsupported++; continue; }
      cells.push(coord);
    }
  }
  const counts = { base, offBase, unsupported, atCeiling };
  if (cells.length === 0) return { placed: 0, skipped: 0, ...counts };

  const placed = paintLayer(cells, terrainType, elevation, executeCommand);
  return { placed, skipped: cells.length - placed, ...counts };
}

/**
 * The glyph as objects: one item per footprint-sized step across the covered cells.
 *
 * Stepped by the item's own size rather than per cell, so a 2x2 building fills the shape instead of
 * refusing at every second cell for overlapping the one before it. A step whose whole footprint is
 * not covered is skipped, which is what keeps the outline readable at the size the glyph was drawn.
 */
export function* shapeTiles(stencil: Stencil, catalogId: string, facing: Rotation | undefined): Iterable<{ x: number; y: number }> {
  if (!getCatalogItem(catalogId)) return;
  const { w: stepX, h: stepY } = pieceSize(facing, catalogId);
  for (let y = 0; y + stepY <= stencil.height; y += stepY) {
    for (let x = 0; x + stepX <= stencil.width; x += stepX) {
      let whole = true;
      for (let dy = 0; dy < stepY && whole; dy++) {
        for (let dx = 0; dx < stepX; dx++) if (!covered(stencil, x + dx, y + dy)) { whole = false; break; }
      }
      if (whole) yield { x, y };
    }
  }
}

export function layStencilObjects(
  state: GridState,
  { origin, stencil, allow, facing }: StencilPlacement,
  catalogId: string,
  executeCommand: (cmd: Command) => ValidationResult,
): StencilResult {
  let placed = 0, skipped = 0;
  for (const { x, y } of shapeTiles(stencil, catalogId, facing)) {
    const at = { x: origin.x + x, y: origin.y + y };
    if (!writable(state, at.x, at.y, allow)) { skipped++; continue; }
    if (executeCommand(placeObjectCommand(piece(state, facing, catalogId, at))).success) placed++;
    else skipped++;
  }
  return { placed, skipped };
}

export function layStencilLines(
  state: GridState, { origin, stencil, allow, facing }: StencilPlacement,
  executeCommand: (cmd: Command) => ValidationResult,
): StencilResult {
  const palette = strokeTilePalette(getAllItems()), curved = strokeTilePalette(getAllItems(), true);
  let placed = 0, skipped = 0;
  for (let y = 0; y < stencil.height; y++) for (let x = 0; x < stencil.width; x++) {
    if (!covered(stencil, x, y)) continue;
    const index = y * stencil.width + x;
    const tile = (stencil.curves?.[index] ? curved : palette).get(strokeTileMask(stencil, index, facing));
    const position = { x: origin.x + x, y: origin.y + y };
    if (!tile || !writable(state, position.x, position.y, allow)) { skipped++; continue; }
    const object: PlacedObject = {
      id: generateObjectId(), ...tile, position,
      elevation: surfaceElevation(getCell(state.cells, position.x, position.y)?.terrain),
    };
    const previous = overlappingCoatings(state, [position], coatingLayer(getCatalogItem(tile.catalogId)));
    const removed: PlacedObject[] = [];
    for (const old of previous) {
      if (executeCommand(removeObjectCommand(old)).success) removed.push(old);
    }
    if (executeCommand(placeObjectCommand(object)).success) placed++;
    else {
      for (const old of removed) executeCommand(placeObjectCommand(old));
      skipped++;
    }
  }
  return { placed, skipped };
}
