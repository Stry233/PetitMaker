/** raise_platform: a rectangle of raised ground with its way up, in one step. */
import { cellSet } from '../../../core/grid/grids';
import { TERRAIN_GRID } from '../../../core/game/profile';
import type { MacroCoord } from '../../../core/model/types';
import { PLATFORM_SIDES, landingDepth, raiseSteppedPlatform, topRect } from '../../../tools/macros';
import { clearBorderNote, clipOccupied, clipPaintable, restingWholly, terrainRectUnder, terrainUnder } from '../cells';
import { argError, formatErrors } from '../feedback';
import { corners } from '../geometry';
import { buildPlaceCmd } from './objects';
import { int, obj, oneOf, req } from '../schema';
import { defineTool } from '../spec';
import { runStrokeBody } from '../stroke';

/** The highest platform one call raises: a ramp climbs one layer, so each further layer needs its own step. */
const PLATFORM_MAX = 3;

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
    access: req(oneOf([...PLATFORM_SIDES], { description: 'The side the ramp goes on.' })),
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
    const landing = landingDepth();
    // Object cells across, from the access side: the landings, then at least three on top.
    const depth = alongX ? y2 - y1 + 1 : x2 - x1 + 1;
    const need = (elevation - 1) * landing + 3;
    if (depth < need) {
      return argError(`a platform at elevation ${elevation} with access on the ${access} needs at least ${need} cells ${alongX ? 'from north to south' : 'from west to east'}`
        + ` for its ${elevation - 1} landing${elevation > 2 ? 's' : ''} and its top; make the rectangle deeper or the platform lower.`);
    }
    const exec = deps.getExecutor();
    const ground = terrainRectUnder({ x1, y1, x2, y2 });
    const stroke = await runStrokeBody(deps, 'the platform', () => raiseSteppedPlatform(
      deps, exec, { cells, ground, elevation, access, landing }, (rampId, anchor) => buildPlaceCmd(deps, rampId, anchor, 0),
    ));
    if ('refusal' in stroke) return stroke.refusal;
    const { reached, ramps } = stroke.result;
    // Why the layer after the last that landed did not.
    const refused = stroke.result.refused === null ? '' : formatErrors(stroke.result.refused);
    if (reached > 0) deps.onFlash?.([cellSet(TERRAIN_GRID, cells)]);
    if (reached < elevation) {
      return {
        isError: true,
        content: `${reached === 0 ? 'Nothing was raised' : `The ground at (${x1},${y1})-(${x2},${y2}) stands at elevation ${reached}, short of ${elevation}, with no ramp`}`
          + `: the rules refused layer ${reached + 1}.\n${refused}`,
        ...(stroke.detail ? { detail: stroke.detail } : {}),
      };
    }
    const [first] = ramps;
    const way = ramps.length === elevation && first
      ? ` A ${first.catalogId} stands at (${first.position.x},${first.position.y}) on the ${access} side; bring the path to its foot.`
        + (elevation > 1 ? ` The ramps up the landings stand at ${ramps.slice(1).map((r) => `(${r.position.x},${r.position.y})`).join(', ')}.` : '')
      : ` ${ramps.length === 0 ? 'No ramp fits' : `Ramps reach elevation ${ramps.length} only`} on the ${access} side as the ground stands (a ramp needs level ground at its foot, one layer below); use find_ramp_sites near the platform.`;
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
