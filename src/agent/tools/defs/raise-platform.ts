/** raise_platform: a rectangle of raised ground with its way up, in one step. */
import { cellSet } from '../../../core/grid/grids';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { mountainLadder } from '../../../core/model/command-build';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { findTrait } from '../../../core/model/traits';
import { getAllItems, getCatalogItem } from '../../../state/catalog';
import { type Corners, clearBorderNote, clipOccupied, clipPaintable, restingWholly, terrainRectUnder, terrainUnder } from '../cells';
import { argError, formatErrors } from '../feedback';
import { corners } from '../geometry';
import { buildPlaceCmd } from './objects';
import { int, obj, oneOf, req } from '../schema';
import { scanRampSites } from './search';
import { defineTool } from '../spec';
import { runStrokeBody } from '../stroke';

const SIDES = ['north', 'south', 'east', 'west'] as const;

/** The highest platform one call raises: a ramp climbs one layer, so each further layer needs its own step. */
const PLATFORM_MAX = 3;

/** Terrain cells deep of each landing a stepped platform keeps on its access side: the longest
 *  one-layer ramp, which climbs from it, and a cell to step off the ramp below. */
function landingDepth(): number {
  let run = 0;
  for (const item of getAllItems()) {
    if (findTrait(item, 'heightDrop')?.layers === 1) run = Math.max(run, item.width, item.height);
  }
  return run + 2;
}

/**
 * Raises a rectangle of ground and puts a ramp on the side asked for, so the raised ground is
 * reachable the moment it exists. Raised ground with no way up is what keeps a builder on the flat.
 */
export const raisePlatformTool = defineTool({
  description: 'Raise a rectangle of ground x1,y1,x2,y2 to an elevation and place a ramp up to it on one side, in one step: '
    + 'a terrace behind buildings, a platform under a court or pool, a step of a stepped garden. '
    + 'access names the side the ramp goes on (the side the path arrives from); the ramp lands as near the middle of that side as the rules allow. '
    + `A platform higher than one layer (at most ${PLATFORM_MAX}) steps down to the access side inside the rectangle: each lower layer is a landing along that whole side with its own ramp, so the way up is built with it; the result names the top. `
    + 'Objects stand on the raised ground on exactly the cells of the rectangle, and the result names the nearest clear cells around it. Build on top with the usual tools; objects take the elevation under them.',
  input: obj({
    ...corners,
    elevation: req(int({ min: 1, max: PLATFORM_MAX, description: 'The elevation of the top; the ground is 0.' })),
    access: req(oneOf([...SIDES], { description: 'The side the ramp goes on.' })),
  }),
  access: 'write',
  example: 'x1: 20, y1: 30, x2: 31, y2: 37, elevation: 1, access: "south"',
  async run(deps, input) {
    const x1 = Math.min(input.x1, input.x2), x2 = Math.max(input.x1, input.x2);
    const y1 = Math.min(input.y1, input.y2), y2 = Math.max(input.y1, input.y2);
    if (x2 - x1 < 2 || y2 - y1 < 2) return argError('a platform is at least 3 cells on each side, so that something can stand on it.');
    const state = deps.getState();
    const { width, height } = state.template;
    if (x1 < 0 || y1 < 0 || x2 >= width || y2 >= height) {
      return argError(`the rectangle runs off the map, whose cells are (0,0)-(${width - 1},${height - 1}); choose a rectangle wholly on it.`);
    }
    const wanted: MacroCoord[] = [];
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) wanted.push({ x, y });
    const zoned = clipPaintable(terrainUnder(wanted, state), state);
    const { cells } = clipOccupied(zoned.cells, state);
    const inZone = restingWholly(wanted, zoned.cells, state), open = restingWholly(wanted, cells, state);
    if (open < wanted.length) {
      return argError(`${wanted.length - open} of the rectangle's cells are off the buildable ground or touch standing objects`
        + `${inZone > open ? ` (${inZone - open} at objects)` : ''}; choose open ground for the whole platform, a clear cell away from anything standing.`);
    }
    const { elevation, access } = input;
    const alongX = access === 'north' || access === 'south';
    const g = terrainRectUnder({ x1, y1, x2, y2 });
    // Each terrain cell's distance in from the access side, and the layer it stands at.
    const inward = (c: MacroCoord): number => (access === 'north' ? c.y - g.y1 : access === 'south' ? g.y2 - c.y : access === 'west' ? c.x - g.x1 : g.x2 - c.x);
    const landing = landingDepth();
    const topOf = (c: MacroCoord): number => Math.min(elevation, 1 + Math.floor(inward(c) / landing));
    // Object cells across, from the access side: the landings, then at least three on top.
    const depth = alongX ? y2 - y1 + 1 : x2 - x1 + 1;
    const need = (elevation - 1) * landing + 3;
    if (depth < need) {
      return argError(`a platform at elevation ${elevation} with access on the ${access} needs at least ${need} cells ${alongX ? 'from north to south' : 'from west to east'}`
        + ` for its ${elevation - 1} landing${elevation > 2 ? 's' : ''} and its top; make the rectangle deeper or the platform lower.`);
    }
    const exec = deps.getExecutor();
    const landed: { ramps: PlacedObject[] } = { ramps: [] };
    // The layers that landed, and why the next one did not.
    let reached = 0, refused = '';
    const stroke = await runStrokeBody(deps, 'the platform', () => {
      for (const layer of mountainLadder(cells, (c) => c, () => 0, topOf)) {
        const painted = exec.execute(layer);
        if (!painted.success) { refused = formatErrors(painted.errors); return; }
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
        if (!site) return;
        const place = buildPlaceCmd(deps, site.rampId, site.anchor, 0);
        if (typeof place === 'string' || !exec.execute(place).success) return;
        // A ramp snaps to its cliff as it lands, so where it stands is read off the map.
        const ramp = deps.getState().objects.get(place.object.id);
        if (ramp) landed.ramps.push(ramp);
      }
    });
    if ('refusal' in stroke) return stroke.refusal;
    if (reached > 0) deps.onFlash?.([cellSet(TERRAIN_GRID, cells)]);
    if (reached < elevation) {
      return {
        isError: true,
        content: `${reached === 0 ? 'Nothing was raised' : `The ground at (${x1},${y1})-(${x2},${y2}) stands at elevation ${reached}, short of ${elevation}, with no ramp`}`
          + `: the rules refused layer ${reached + 1}.\n${refused}`,
        ...(stroke.detail ? { detail: stroke.detail } : {}),
      };
    }
    const [first] = landed.ramps;
    const way = landed.ramps.length === elevation && first
      ? ` A ${first.catalogId} stands at (${first.position.x},${first.position.y}) on the ${access} side; bring the path to its foot.`
        + (elevation > 1 ? ` The ramps up the landings stand at ${landed.ramps.slice(1).map((r) => `(${r.position.x},${r.position.y})`).join(', ')}.` : '')
      : ` ${landed.ramps.length === 0 ? 'No ramp fits' : `Ramps reach elevation ${landed.ramps.length} only`} on the ${access} side as the ground stands (a ramp needs level ground at its foot, one layer below); use find_ramp_sites near the platform.`;
    // The top's object cells: those resting wholly on terrain past the landings.
    const top = topRect({ x1, y1, x2, y2 }, access, (elevation - 1) * landing);
    const stepped = elevation > 1 ? ` Its top at elevation ${elevation} is (${top.x1},${top.y1})-(${top.x2},${top.y2}); the landings between stand lower.` : '';
    return {
      isError: false,
      content: `Raised a ${x2 - x1 + 1}x${y2 - y1 + 1} platform to elevation ${elevation} at (${x1},${y1})-(${x2},${y2}).${stepped}${way} Objects stand on its raised ground on exactly those cells.${clearBorderNote(wanted, state)}`,
      ...(stroke.detail ? { detail: stroke.detail } : {}),
    };
  },
});

/** The object cells of `r` resting wholly on terrain `skip` cells or more in from its `access` side:
 *  object cell d in rests on terrain cells d and d + 1 in. */
function topRect(r: Corners, access: typeof SIDES[number], skip: number): Corners {
  if (skip === 0) return r;
  if (access === 'west') return { ...r, x1: r.x1 + skip };
  if (access === 'east') return { ...r, x2: r.x2 - skip };
  if (access === 'north') return { ...r, y1: r.y1 + skip };
  return { ...r, y2: r.y2 - skip };
}
