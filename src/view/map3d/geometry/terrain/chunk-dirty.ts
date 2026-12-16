/**
 * What a 3D edit reaches beyond the ring `view/shared/terrain/chunk-dirty.ts:dirtyChunksFor`
 * covers: a water cell's sides depend on whether they pour, which the mountains at the ends of
 * its line of water decide, so an edit reaches the water in line with it as well.
 */
import { TerrainType, type GridState, type MacroCoord } from '../../../../core/model/types';
import { getCell } from '../../../../core/model/grid-model';
import { NEIGHBORS4 } from '../../../../core/grid/directions';

/** The water cells in line with `cells`, each run followed along both axes until it ends: the cells
 *  whose waterfall faces an edit of `cells` can open or close from beyond their neighbourhood. */
export function waterInLine(state: GridState, cells: readonly MacroCoord[]): MacroCoord[] {
  const out: MacroCoord[] = [];
  const isWater = (x: number, y: number): boolean => getCell(state.cells, x, y)?.terrain?.type === TerrainType.Water;
  for (const { x, y } of cells) {
    for (const [dx, dy] of NEIGHBORS4) {
      for (let cx = x + dx, cy = y + dy; isWater(cx, cy); cx += dx, cy += dy) out.push({ x: cx, y: cy });
    }
  }
  return out;
}
