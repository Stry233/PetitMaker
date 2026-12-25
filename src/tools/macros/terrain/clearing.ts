/** What a clear of object cells takes with it and what it leaves standing. */
import { footprintCells, terrainCellsUnder } from '../../../core/grid/footprint';
import { cellKey } from '../../../core/grid/rect';
import { isCoating } from '../../../core/model/catalog/traits';
import type { GridState, MacroCoord, PlacedObject } from '../../../core/model/types';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { objectRect } from '../../../state/objects/object-geometry';
import { forecourtTerrain } from '../../placement/forecourt';

/** The object cells locked objects stand on, by `cellKey`: a clear skips them, so a locked object stays whole. */
export function lockedObjectCells(state: GridState): Set<string> {
  const lockedCells = new Set<string>();
  for (const o of state.objects.values()) {
    if (!o.locked) continue;
    const r = objectRect(o);
    for (const c of footprintCells(r.x, r.y, r.w, r.h)) lockedCells.add(cellKey(c.x, c.y));
  }
  return lockedCells;
}

/**
 * A clear of the object cells `asked`: the unlocked objects touching them, which it removes, and the cells
 * of `terrain` it may flatten. The ground an object left standing rests on stays as it is (V-PLACE-BLOCK),
 * and so does a standing house's forecourt (`placement/forecourt.ts`); a coating left standing keeps no ground.
 */
export function clearingPlan(
  state: GridState, asked: readonly MacroCoord[], terrain: readonly MacroCoord[],
): { removed: PlacedObject[]; cells: MacroCoord[] } {
  const clearing = new Set(asked.map((c) => cellKey(c.x, c.y)));
  const removed: PlacedObject[] = [];
  const kept = new Set<string>();
  for (const o of state.objects.values()) {
    const r = objectRect(o);
    if (!o.locked && footprintCells(r.x, r.y, r.w, r.h).some((c) => clearing.has(cellKey(c.x, c.y)))) {
      removed.push(o);
      continue;
    }
    const item = getCatalogItem(o.catalogId);
    if (item && isCoating(item)) continue;
    for (const t of [...terrainCellsUnder(r), ...forecourtTerrain(o, item)]) kept.add(cellKey(t.x, t.y));
  }
  return { removed, cells: terrain.filter((t) => !kept.has(cellKey(t.x, t.y))) };
}
