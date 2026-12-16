/** Where a grid cell stands on screen, through whatever projection the active view gives. */
import type { ViewProjection } from '../../../tools/pointer/runtime';
import { GRIDS } from '../../../core/game/profile';
import { gridCellCentre, type GridId } from '../../../core/grid/grids';
import type { MacroCoord } from '../../../core/model/types';

/** The screen point of the centre of `cell` of `grid`. The grids differ in where a cell's centre
 *  lies (a terrain cell's is the object grid's corner), so a handle that marks a cell asks here and
 *  adds no half cell of its own. A fractional `cell` gives the point that far from the centre. */
export function cellCentreOnScreen(projection: Pick<ViewProjection, 'cellToScreen'>, grid: GridId, cell: MacroCoord): ReturnType<ViewProjection['cellToScreen']> {
  const centre = gridCellCentre(GRIDS[grid], cell);
  return projection.cellToScreen(centre.x, centre.y);
}
