/**
 * Plates a later cut broke into pieces, registered again one plate per connected piece with the ids
 * kept dense.
 */
import { components } from '../../../../core/grid/cell-sets';
import { indexBounds } from '../../../../core/grid/rect';
import type { Plate } from './plates';

/** Every plate cut into pieces by the crown, re-registered one plate per piece: the largest keeps
 *  the id, the rest are appended, and a plate the crown consumed entirely is dropped. Returns where
 *  the plaza's plate ended up. */
export function splitDonors(
  plates: Plate[], plateOf: Int16Array, W: number, H: number, hubPlateId: number,
): number {
  const added: Plate[] = [];
  for (const plate of plates) {
    if (plate.cells.length === 0) continue;
    const pieces = surfacesOf(plate.cells, W, H);
    if (pieces.length < 2) continue;
    pieces.sort((a, b) => b.length - a.length);
    plate.cells = pieces[0]!;
    plate.rect = indexBounds(plate.cells, W);
    for (const piece of pieces.slice(1)) {
      const id = plates.length + added.length;
      for (const i of piece) plateOf[i] = id;
      added.push({ id, rect: indexBounds(piece, W), cells: piece, tier: plate.tier, relief: plate.relief });
    }
  }
  plates.push(...added);
  return compact(plates, plateOf, hubPlateId);
}

/** Drops the emptied plates and renumbers what is left, so `plates[id].id === id` holds — the
 *  invariant every `plateOf` lookup in the tree rests on. */
function compact(plates: Plate[], plateOf: Int16Array, hubPlateId: number): number {
  const remap = new Map<number, number>();
  const kept: Plate[] = [];
  for (const plate of plates) {
    if (plate.cells.length === 0) continue;
    remap.set(plate.id, kept.length);
    plate.id = kept.length;
    kept.push(plate);
  }
  plates.length = 0;
  plates.push(...kept);
  for (let i = 0; i < plateOf.length; i++) {
    const id = plateOf[i]!;
    if (id >= 0) plateOf[i] = remap.get(id) ?? -1;
  }
  return remap.get(hubPlateId) ?? 0;
}

/** The cells as 4-connected surfaces, each ascending. */
export function surfacesOf(cells: readonly number[], W: number, H: number): number[][] {
  const own = new Set(cells);
  const piece = components(own, W, H);
  const out: number[][] = [];
  for (const i of own) (out[piece.get(i)!] ??= []).push(i);
  return out.map((cellsOf) => cellsOf.sort((a, b) => a - b));
}
