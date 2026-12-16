/** What a transfer carried, counted again from the two maps rather than from the transfer's own refusals. */
import { getCell } from '../../../core/model/grid-model';
import { landmarkObjects } from '../../../core/model/planet/landmarks';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import type { GridState, MacroCoord } from '../../../core/model/types';

/** The terrain cells `state`'s landmarks rest on, which a transfer leaves behind with them. */
export function underLandmarks(state: GridState): Set<string> {
  return new Set(landmarkObjects(state).flatMap((o) => terrainCellsUnder({ x: o.position.x, y: o.position.y, w: o.width ?? 0, h: o.height ?? 0 })).map((c) => `${c.x},${c.y}`));
}

/** The operation's counting, written again from outside: each source terrain cell outside its
 *  landmarks' ground, against the cell it would land on. */
export function diffOf(source: GridState, dest: GridState, offset: MacroCoord): {
  moved: { cells: number; objects: number };
  dropped: { cells: number; objects: number };
} {
  let movedCells = 0, droppedCells = 0;
  const behind = underLandmarks(source);
  for (let y = 0; y < source.template.height; y++) {
    for (let x = 0; x < source.template.width; x++) {
      if (!source.cells[y]?.[x]?.terrain || behind.has(`${x},${y}`)) continue;
      if (getCell(dest.cells, x + offset.x, y + offset.y)?.terrain) movedCells++;
      else droppedCells++;
    }
  }
  let movedObjects = 0, droppedObjects = 0;
  for (const o of source.objects.values()) {
    if (o.locked) continue;
    if (dest.objects.has(o.id)) movedObjects++;
    else droppedObjects++;
  }
  return {
    moved: { cells: movedCells, objects: movedObjects },
    dropped: { cells: droppedCells, objects: droppedObjects },
  };
}
