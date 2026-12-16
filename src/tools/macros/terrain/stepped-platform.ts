/**
 * A platform raised with its way up: a rectangle of ground that steps down to one side, each lower layer a
 * landing along that whole side, and a ramp up each layer on the cliff the layer begins at.
 */
import type { CommandExecutor } from '../../../core/commands/command-executor';
import { mountainLadder } from '../../../core/model/command-build';
import { findTrait } from '../../../core/model/catalog/traits';
import type { MacroCoord, PlaceObjectCommand, PlacedObject, ValidationError } from '../../../core/model/types';
import { getAllItems, getCatalogItem } from '../../../state/catalog/catalog';
import { scanRampSites, type RampScanSource } from '../../placement/sites';

export const PLATFORM_SIDES = ['north', 'south', 'east', 'west'] as const;
type PlatformSide = typeof PLATFORM_SIDES[number];

type Corners = { x1: number; y1: number; x2: number; y2: number };

/** Terrain cells deep of each landing a stepped platform keeps on its access side: the longest
 *  one-layer ramp, which climbs from it, and a cell to step off the ramp below. */
export function landingDepth(): number {
  let run = 0;
  for (const item of getAllItems()) {
    if (findTrait(item, 'heightDrop')?.layers === 1) run = Math.max(run, item.width, item.height);
  }
  return run + 2;
}

/** A platform to raise: its terrain `cells` within the terrain rectangle `ground`, the elevation of its
 *  top, the side its ramps go on and how deep each landing is (`landingDepth`). */
interface SteppedPlatform {
  cells: readonly MacroCoord[];
  ground: Corners;
  elevation: number;
  access: PlatformSide;
  landing: number;
}

/**
 * Raises `platform` layer by layer through `exec` and puts one ramp up each layer, centred on the cliff
 * that layer's ground begins at, as far as the rules allow. `placeRamp` gives the placement command of a
 * ramp at an anchor, or a string where none can be made. Returns the layers that landed (`reached`), the
 * errors that refused the next one (null where every layer landed), and the ramps as they stand, lowest
 * first; the ramps stop at the first layer no ramp fits.
 */
export function raiseSteppedPlatform(
  deps: RampScanSource, exec: Pick<CommandExecutor, 'execute'>, platform: SteppedPlatform,
  placeRamp: (rampId: string, anchor: MacroCoord) => PlaceObjectCommand | string,
): { reached: number; refused: ValidationError[] | null; ramps: PlacedObject[] } {
  const { cells, ground: g, elevation, access, landing } = platform;
  const alongX = access === 'north' || access === 'south';
  // Each terrain cell's distance in from the access side, and the layer it stands at.
  const inward = (c: MacroCoord): number => (access === 'north' ? c.y - g.y1 : access === 'south' ? g.y2 - c.y : access === 'west' ? c.x - g.x1 : g.x2 - c.x);
  const topOf = (c: MacroCoord): number => Math.min(elevation, 1 + Math.floor(inward(c) / landing));
  const landed: { ramps: PlacedObject[] } = { ramps: [] };
  // The layers that landed, and why the next one did not.
  let reached = 0;
  for (const layer of mountainLadder(cells, (c) => c, () => 0, topOf)) {
    const painted = exec.execute(layer);
    if (!painted.success) return { reached, refused: painted.errors, ramps: landed.ramps };
    reached = layer.elevation;
  }
  const middle = alongX ? (g.x1 + g.x2) / 2 : (g.y1 + g.y2) / 2;
  const outer = access === 'north' ? g.y1 : access === 'south' ? g.y2 : access === 'west' ? g.x1 : g.x2;
  const inwardSign = access === 'north' || access === 'west' ? 1 : -1;
  // One ramp up each layer, centred on the cliff that layer's ground begins at.
  for (let layer = 1; layer <= elevation; layer++) {
    const edge = outer + inwardSign * (layer - 1) * landing;
    const onSide = (c: MacroCoord): boolean => (alongX
      ? Math.abs(c.y - edge) <= 1 && c.x >= g.x1 && c.x <= g.x2
      : Math.abs(c.x - edge) <= 1 && c.y >= g.y1 && c.y <= g.y2);
    // A ramp runs from its anchor across its width, so one centred on the side is anchored half its width before the middle.
    const offCentre = (s: { anchor: MacroCoord; rampId: string }): number => {
      const centred = Math.floor(middle - (getCatalogItem(s.rampId)?.width ?? 1) / 2);
      return alongX ? Math.abs(s.anchor.x - centred) + Math.abs(s.anchor.y - edge) : Math.abs(s.anchor.y - centred) + Math.abs(s.anchor.x - edge);
    };
    const near = alongX ? { x: Math.floor(middle), y: edge } : { x: edge, y: Math.floor(middle) };
    const site = scanRampSites(deps, near, 10)
      .filter((s) => s.highElev === layer && onSide(s.anchor))
      .sort((p, q) => offCentre(p) - offCentre(q))[0];
    if (!site) break;
    const place = placeRamp(site.rampId, site.anchor);
    if (typeof place === 'string' || !exec.execute(place).success) break;
    // A ramp snaps to its cliff as it lands, so where it stands is read off the map.
    const ramp = deps.getState().objects.get(place.object.id);
    if (ramp) landed.ramps.push(ramp);
  }
  return { reached, refused: null, ramps: landed.ramps };
}

/** The object cells of `r` resting wholly on terrain `skip` cells or more in from its `access` side:
 *  object cell d in rests on terrain cells d and d + 1 in. */
export function topRect(r: Corners, access: PlatformSide, skip: number): Corners {
  if (skip === 0) return r;
  if (access === 'west') return { ...r, x1: r.x1 + skip };
  if (access === 'east') return { ...r, x2: r.x2 - skip };
  if (access === 'north') return { ...r, y1: r.y1 + skip };
  return { ...r, y2: r.y2 - skip };
}
