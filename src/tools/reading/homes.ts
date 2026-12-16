/**
 * How a map's homes and locked pieces stand among what else is placed: which kinds of home it
 * holds, which homes stand against one another, which have a road in reach, and what presses
 * against each locked piece.
 */
import type { GridState } from '../../core/model/types';
import { objectRect } from '../../state/objects/object-geometry';
import { getCatalogItem, getPlaceableByRole, roleOf } from '../../state/catalog/catalog';
import { isCoatingItem, isCrossing } from '../../core/model/catalog/traits';
import { cellKey } from '../../core/grid/rect';

/** The kinds of home the catalogue offers, and the ids of those no unlocked object on the map is. */
export function homeKinds(state: GridState): { kinds: number; missing: string[] } {
  const all = getPlaceableByRole('home');
  const placed = new Set([...state.objects.values()].filter((o) => !o.locked).map((o) => o.catalogId));
  return { kinds: all.length, missing: all.filter((b) => !placed.has(b.id)).map((b) => b.id) };
}

/** How many unlocked homes stand within a cell of another. */
export function packedHomes(state: GridState): number {
  const homes = [...state.objects.values()].filter((o) => !o.locked && roleOf(o) === 'home').map((o) => objectRect(o));
  const packed = new Set<number>();
  for (let i = 0; i < homes.length; i++) for (let j = i + 1; j < homes.length; j++) {
    const a = homes[i]!, b = homes[j]!;
    const gapX = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
    const gapY = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
    if (Math.max(gapX, gapY) <= 1) { packed.add(i); packed.add(j); }
  }
  return packed.size;
}

/** The unlocked homes, and how many of them have a road cell within `reach` cells of their footprint. */
export function homesNearRoad(state: GridState, reach: number): { homes: number; served: number } {
  const roadCells = new Set<string>();
  const homes = [...state.objects.values()].filter((o) => !o.locked && roleOf(o) === 'home');
  for (const o of state.objects.values()) {
    if (isCoatingItem(getCatalogItem(o.catalogId))) roadCells.add(cellKey(o.position.x, o.position.y));
  }
  let served = 0;
  for (const b of homes) {
    const r = objectRect(b);
    let near = false;
    outer: for (let y = Math.floor(r.y) - reach; y <= r.y + r.h + reach && !near; y++)
      for (let x = Math.floor(r.x) - reach; x <= r.x + r.w + reach; x++)
        if (roadCells.has(cellKey(x, y))) { near = true; break outer; }
    if (near) served++;
  }
  return { homes: homes.length, served };
}

/** Each locked object, in the map's order, with its footprint's corner and how many unlocked objects
 *  that are neither a road surface nor a crossing stand less than a cell from its footprint. */
export function pressedAgainstLocked(state: GridState): { x: number; y: number; flush: number }[] {
  const out: { x: number; y: number; flush: number }[] = [];
  for (const lk of state.objects.values()) {
    if (!lk.locked) continue;
    const r = objectRect(lk);
    let flush = 0;
    for (const o of state.objects.values()) {
      if (o.locked) continue;
      const item = getCatalogItem(o.catalogId);
      if (isCoatingItem(item) || isCrossing(item)) continue;
      const or = objectRect(o);
      const gapX = Math.max(r.x - (or.x + or.w), or.x - (r.x + r.w));
      const gapY = Math.max(r.y - (or.y + or.h), or.y - (r.y + r.h));
      if (Math.max(gapX, gapY) < 1) flush++;
    }
    out.push({ x: r.x, y: r.y, flush });
  }
  return out;
}
