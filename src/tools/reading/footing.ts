/*
 * Where a person can stand on a map for what is on its ground, as one mask. The maze's ends and the
 * way between them read it; which items a person walks through is the catalog's answer.
 */
import type { GridState, MacroCoord } from '../../core/model/types';
import { getCell } from '../../core/model/grid-model';
import { terrainCellsUnder } from '../../core/grid/footprint';
import { isBridge, isCoatingItem, isRug } from '../../core/model/catalog/traits';
import { isLaidLandmark, landmarkBuildingRects } from '../../core/model/planet/landmarks';
import { standingSurfaceOf } from '../../core/domain/terrain/terrain-surface';
import { getCatalogItem, isWalkedThrough } from '../../state/catalog/catalog';
import { objectRect } from '../../state/objects/object-geometry';

/**
 * Where a person cannot stand on `state` for what is on the ground, indexed y * width + x: water, a
 * ramp (walked along its slope, never stood on as ground), and any object other than one a person
 * walks through (`isWalkedThrough`, as the walking views have it), a surface laid on the ground (a
 * coating or a rug) or a bridge, whose deck passes over the ground. A landmark stops a person only
 * at its building; the rest of its footprint is ground a person walks on.
 */
export function personBlockedMask(state: GridState): Uint8Array {
  const { width: W, height: H } = state.template;
  const out = new Uint8Array(W * H);
  const mark = ({ x, y }: MacroCoord): void => { if (x >= 0 && y >= 0 && x < W && y < H) out[y * W + x] = 1; };
  for (const obj of state.objects.values()) {
    if (isLaidLandmark(obj)) continue;
    const item = getCatalogItem(obj.catalogId);
    if (isWalkedThrough(item) || isCoatingItem(item) || isRug(item) || isBridge(item)) continue;
    for (const c of terrainCellsUnder(objectRect(obj, item))) mark(c);
  }
  for (const rect of landmarkBuildingRects(state)) for (const c of terrainCellsUnder(rect)) mark(c);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (standingSurfaceOf(getCell(state.cells, x, y)?.terrain) === 'water') mark({ x, y });
  return out;
}
