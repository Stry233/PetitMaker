/** The rectangle a stencil is drawn into: the painted region's bounding box, or the buildable map when nothing is painted. */
import type { MacroCoord } from '../../../core/model/types';
import { boundsWhere, cellsBounds, type Rect } from '../../../core/grid/rect';

/** The rectangle a stencil is drawn into: the painted region's bounding box, or the whole map. */
export interface StencilBox { origin: MacroCoord; width: number; height: number }

/**
 * The space a stencil fills: the painted region's bounding box, or the whole buildable map when
 * nothing is painted.
 *
 * No region means the whole map, the way it does for every other kind. It is the buildable extent
 * rather than the template's, so a letter is fitted to the land instead of to the sea around it --
 * fitted to the full grid, a glyph on a map whose land fills half of it comes out at half size with
 * its ends in the water.
 */
export function islandBox(
  state: { template: { width: number; height: number }; cells: { zone: number }[][] }, buildableZone: (z: number) => boolean,
): StencilBox | null {
  const { width, height } = state.template;
  return stencilBoxOf(boundsWhere(width, height, (x, y) => {
    const zone = state.cells[y]?.[x]?.zone;
    return zone !== undefined && buildableZone(zone);
  }));
}

/** The bounding box of a painted region, or null when nothing is painted. */
export function regionBox(region: readonly MacroCoord[]): StencilBox | null {
  return stencilBoxOf(cellsBounds(region));
}

const stencilBoxOf = (r: Rect | null): StencilBox | null =>
  r && { origin: { x: r.x, y: r.y }, width: r.w, height: r.h };
