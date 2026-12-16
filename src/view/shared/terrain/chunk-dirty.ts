/**
 * Which chunks an edit redraws, in both views. What a cell draws depends on the cells around it
 * (a cut's backing and a fillet's split read the neighbours in 2D; exposed faces, backing and
 * silhouette tiers in 3D), so an edit dirties the chunks covering the changed cells expanded by
 * one cell in every direction.
 */
import type { MacroCoord } from '../../../core/model/types';
import { bucketOf, bucketCounts } from '../../../core/grid/buckets';
import { chunkKey } from '../../../core/grid/rect';

export function dirtyChunksFor(cells: readonly MacroCoord[], mapWidth: number, mapHeight: number): Set<string> {
  const { cols, rows } = bucketCounts(mapWidth, mapHeight);
  const maxCx = cols - 1, maxCy = rows - 1;
  const out = new Set<string>();
  for (const { x, y } of cells) {
    const lo = bucketOf(x - 1, y - 1), hi = bucketOf(x + 1, y + 1);
    const cx0 = Math.max(0, lo.cx), cx1 = Math.min(maxCx, hi.cx);
    const cy0 = Math.max(0, lo.cy), cy1 = Math.min(maxCy, hi.cy);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) out.add(chunkKey(cx, cy));
    }
  }
  return out;
}
