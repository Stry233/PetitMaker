/**
 * V-ZONE-01: Zone Restriction (pre-command)
 *
 * Rejects painting, erasing or placing on a non-Grass zone: only Grass is
 * buildable, except that an item's `groundZones` trait may let its footprint stand wholly on sand
 * (and, with `acrossBoundary`, across grass and sand). A landmark stands on the ground its profile names instead
 * (`core/game/profile.ts:LandmarkGround`), read from each cell's own ground. A template records grass
 * under a locked landmark, and the collision rules (V-PLACE-BLOCK / V-PLACE-OVERLAP) keep terrain and
 * objects off that footprint. A planet-session ground edit rewrites the zone
 * itself and is checked only for bleed.
 *
 * Guarantees:
 * - Reports one error per invalid cell (not one per command).
 * - Cells outside the grid (getCell null) are illegal for placement (an object
 *   can't hang over the void) but skipped for terrain edits (can't paint off-map).
 */
import {
  CommandType,
  type Command,
  type GridState,
  type MacroCoord,
  type ValidationError,
} from '../../core/model/types';
import { getCell, clearsTerrain, commandGrid } from '../../core/model/grid-model';
import { cellKey, type Rect } from '../../core/grid/rect';
import { BUILDABLE_ZONES, SAND_ZONE, UNBUILDABLE_ZONES, groundZone, isBuildableZone, isSandZone, zoneName } from '../../core/game/zones';
import { groundZonesOf } from '../../core/model/catalog/traits';
import { getCatalogItem } from '../../state/catalog/catalog';
import { GRIDS, HALF_GRID, landmarkSpec } from '../../core/game/profile';
import { landmarkGroundHolds } from '../../core/model/planet/landmarks';
import { getPlacedObjectSize } from '../../state/objects/object-geometry';
import { tableUnder } from '../../state/objects/table-top';
import { footprintCells } from '../../core/grid/footprint';
import { evidenceOn, gridCellsUnder } from '../../core/grid/grids';
import { rimGrassQuarters, rimSandQuarters } from '../../core/model/planet/shore';
import { definePreRule } from '../define';

function extractCells(cmd: Command): MacroCoord[] {
  switch (cmd.type) {
    case CommandType.PaintTerrain:
    case CommandType.EraseTerrain:
      return cmd.cells;
    default:
      return [];
  }
}

/** A ground command's own cells, and whether they end the command without terrain. */
interface GroundCells { cells: ReadonlySet<string>; clears: boolean }

/** Whether a right, down or down-right neighbour of `coord` holds terrain once the command has
 *  applied. The command's own cells hold terrain afterwards unless it clears them. */
function bleedsOnto(state: GridState, coord: MacroCoord, own: GroundCells): boolean {
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1]] as const) {
    const x = coord.x + dx, y = coord.y + dy;
    const held = own.cells.has(cellKey(x, y)) ? !own.clears : getCell(state.cells, x, y)?.terrain != null;
    if (held) return true;
  }
  return false;
}

/** Whether a terrain block painted at `coord` would bleed onto ground `buildableAt` refuses (`null`
 *  off the map, which takes any bleed). A block renders shifted half a cell up-left of the zone
 *  grid, so it reaches its up, left and up-left neighbours; at a convex coast corner only the
 *  diagonal may be off grass. A plan over a template asks this with its own reading of the ground. */
export function bleedsOffBuildable(buildableAt: (x: number, y: number) => boolean | null, coord: MacroCoord): boolean {
  for (const [dx, dy] of [[0, -1], [-1, 0], [-1, -1]] as const) {
    if (buildableAt(coord.x + dx, coord.y + dy) === false) return true;
  }
  return false;
}

/** `bleedsOffBuildable` over the map's zones: V-ZONE-01's paint test. */
export function paintBleedsOffBuildable(state: Pick<GridState, 'cells'>, coord: MacroCoord): boolean {
  return bleedsOffBuildable((x, y) => {
    const n = getCell(state.cells, x, y);
    return n ? isBuildableZone(n.zone) : null;
  }, coord);
}

/** Whether every quarter cell under `rect` is ground the item may take: a quarter of a grass cell or one
 *  `rimGrassQuarters` gives to the grass, and with `sand` a quarter of a sand cell or one `rimSandQuarters`
 *  gives to the sand. A footprint on half steps reaches onto the shore rim this way. */
function standsOnQuarters(state: Pick<GridState, 'cells'>, rect: Rect, sand: boolean): boolean {
  const zoneAt = (x: number, y: number) => getCell(state.cells, x, y)?.zone;
  const sandAt = (x: number, y: number): boolean => {
    const cell = getCell(state.cells, x, y);
    return cell != null && isSandZone(groundZone(cell));
  };
  const quarters = gridCellsUnder(GRIDS[HALF_GRID], rect);
  return quarters.length > 0 && quarters.every((quarter) => {
    const x = Math.floor(quarter.x / 2), y = Math.floor(quarter.y / 2);
    const i = quarter.x - 2 * x, j = quarter.y - 2 * y;
    if (isBuildableZone(zoneAt(x, y)) || (sand && sandAt(x, y))) return true;
    const bit = 1 << (j * 2 + i);
    return (rimGrassQuarters(zoneAt, x, y) & bit) !== 0 || (sand && (rimSandQuarters(zoneAt, sandAt, x, y) & bit) !== 0);
  });
}

const SAND = zoneName(SAND_ZONE);
const UNBUILDABLE = UNBUILDABLE_ZONES.join('/');

export const zoneRestrictionRule = definePreRule({
  id: 'V-ZONE-01',
  description: `Build only on ${BUILDABLE_ZONES} zone. ${UNBUILDABLE.charAt(0).toUpperCase()}${UNBUILDABLE.slice(1)} reject all edits, except that an item whose groundZones trait allows ${SAND} may also stand wholly on ${SAND}; a footprint may cross from ${BUILDABLE_ZONES} to ${SAND} only when the trait allows the crossing. The ${BUILDABLE_ZONES} reaches half a cell onto the shore rim: a quarter of a rim cell counts as ${BUILDABLE_ZONES} where a ${BUILDABLE_ZONES} cell touches the quarter's nearest corner, so a footprint on half cells may cover it, and a footprint on whole cells never stands on a rim cell. Where the trait allows the crossing, a quarter of a rim cell that no ${BUILDABLE_ZONES} cell gives to the ${BUILDABLE_ZONES} counts as ${SAND} where a ${SAND} cell touches its nearest corner, so such an item may stand anywhere on the rim between ${BUILDABLE_ZONES} and ${SAND}, and only the sea stops it; a landmark is read cell by cell and never reaches the rim. An item standing on a table is judged by the table under it.`,
  // Not RemoveObject: removal must always succeed, whatever the zone under the object. Gated by zone,
  // an object standing on non-grass could never be cleared — stuck in state and rendered forever.
  appliesTo: [CommandType.PaintTerrain, CommandType.EraseTerrain, CommandType.PlaceObject],
  validate(cmd, state, fail) {
    const errors: ValidationError[] = [];

    // PlaceObject: Every cell the (rotated) footprint covers must be buildable,
    // not just the top-left anchor. Cells off the map (getCell null) are open
    // sea — treated as illegal, so an object can't hang over the void. The
    // footprint is swept as covered cells: this rule runs after V-PLACE-TRAIT,
    // which may have snapped a halfStep item onto a half cell, and `pos + integer
    // offset` from a half origin names cells that do not exist — every lookup
    // would come back null and reject the placement outright.
    if (cmd.type === CommandType.PlaceObject) {
      const { w, h } = getPlacedObjectSize(cmd.object);
      const landmark = landmarkSpec(cmd.object.catalogId);
      if (landmark?.ground === 'coast') {
        const rect = { x: cmd.object.position.x, y: cmd.object.position.y, width: w, height: h };
        const zoneAt = (x: number, y: number) => { const c = getCell(state.cells, x, y); return c ? groundZone(c) : undefined; };
        if (landmarkGroundHolds(landmark, rect, cmd.object.rotation, zoneAt)) return [];
        return [fail('error.landmark_coast', evidenceOn(commandGrid(cmd), footprintCells(rect.x, rect.y, w, h)))];
      }
      // Each footprint cell is buildable ground, sand, or neither; the item's ground zones say which
      // it may stand wholly on, and whether its footprint may take both.
      const item = getCatalogItem(cmd.object.catalogId);
      // An item on a table stands on its top, and the table answers for the ground under both.
      if (tableUnder(state, cmd.object, item)) return [];
      const zones = item ? groundZonesOf(item) : { onGrass: true, onSand: false, acrossBoundary: false };
      const footprint = footprintCells(cmd.object.position.x, cmd.object.position.y, w, h);
      let grass = 0, sand = 0;
      for (const c of footprint) {
        const cell = getCell(state.cells, c.x, c.y);
        const kind = !cell ? null : isBuildableZone(cell.zone) ? 'grass' : isSandZone(groundZone(cell)) ? 'sand' : null;
        if (kind === 'grass' && zones.onGrass) grass++;
        else if (kind === 'sand' && zones.onSand) sand++;
        else errors.push(fail('error.zone_restricted', evidenceOn(commandGrid(cmd), [c])));
      }
      if (errors.length === 0 && grass > 0 && sand > 0 && !zones.acrossBoundary) {
        errors.push(fail('error.across_zone_boundary', evidenceOn(commandGrid(cmd), footprint)));
      }
      // Read cell by cell the footprint is refused; read quarter by quarter it may stand on grass, or on
      // grass and sand where the item may cross between them. A landmark keeps the first reading, the one
      // its planet's template is held to wherever it is stored.
      const body = { x: cmd.object.position.x, y: cmd.object.position.y, w, h };
      const across = zones.onSand && zones.acrossBoundary;
      if (errors.length > 0 && !landmark && zones.onGrass && standsOnQuarters(state, body, across)) return [];
      return errors;
    }

    // Terrain edits: per-cell; off-map cells are skipped (you can't paint outside
    // the grid anyway). A ground edit (planet session) rewrites the zone itself,
    // so the current zone is no obstacle; one that leaves sea or sand asks the bleed question below,
    // the only reader of the command's own cell set.
    const cells = extractCells(cmd);
    const ground = cmd.type === CommandType.PaintTerrain || cmd.type === CommandType.EraseTerrain ? cmd.ground : undefined;
    const groundEdit = ground !== undefined;
    const own: GroundCells | null = groundEdit && !isBuildableZone(ground) ? {
      cells: new Set(cells.map((c) => cellKey(c.x, c.y))),
      clears: clearsTerrain(cmd),
    } : null;
    for (const coord of cells) {
      const cell = getCell(state.cells, coord.x, coord.y);
      if (!cell) continue;
      if (!groundEdit && !isBuildableZone(cell.zone)) {
        errors.push(fail('error.zone_restricted', evidenceOn(commandGrid(cmd), [coord])));
        continue;
      }
      // The mirror of the bleed guard below: a block bleeds onto its up, left and up-left cells, so a
      // ground edit may not turn a cell to sea or sand while its right, down or down-right neighbour
      // still holds a block after the command.
      if (own && bleedsOnto(state, coord, own)) {
        errors.push(fail('error.ground_under_block', evidenceOn(commandGrid(cmd), [coord])));
        continue;
      }
      // A painted block's top-left micro-block lands in the (x-1, y-1) cell, so all three up-left
      // neighbours must be buildable (`paintBleedsOffBuildable`). Erase doesn't bleed.
      if (cmd.type === CommandType.PaintTerrain && !groundEdit && paintBleedsOffBuildable(state, coord)) {
        errors.push(fail('error.zone_restricted', evidenceOn(commandGrid(cmd), [coord])));
      }
    }
    return errors;
  },
});
