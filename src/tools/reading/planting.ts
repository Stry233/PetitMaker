/**
 * How a map is planted: the plants gathered into the patches they stand in, each with the facts of
 * its shape and species, and how the plants spread over the map's quarters. A reader decides what
 * reads as a bed, a row, an orchard or noise.
 */
import type { GridState } from '../../core/model/types';
import { isDecoration, roleOf } from '../../state/catalog/catalog';
import { entriesNear, getObjectIndex } from '../../state/objects/object-index';

/** One patch of plants: unlocked plants joined wherever two stand within two cells of each other. */
interface PlantingCluster {
  /** The patch's box over its plants' positions, both ends included. */
  x1: number; y1: number; x2: number; y2: number;
  /** How many plants it holds. */
  count: number;
  /** How many kinds of plant it holds, and how many of its plants are of the commonest kind. */
  species: number;
  commonest: number;
  /** How many of its plants are ground cover. */
  groundcover: number;
  /** Every plant stands on one grid of pitch two or three from the box's corner. */
  lattice: boolean;
}

/** The map's unlocked plants as patches, in the order their first plant was placed, and their count. */
export function plantingClusters(state: GridState): { clusters: PlantingCluster[]; plants: number } {
  const plants = [...state.objects.values()].filter((o) => !o.locked && isDecoration(o));
  if (plants.length === 0) return { clusters: [], plants: 0 };
  const parent = new Map<number, number>();
  const find = (a: number): number => { let r = a; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(a, r); return r; };
  plants.forEach((_, i) => parent.set(i, i));
  // Candidates come from the object index's neighbourhood, a superset of the plants within reach.
  const index = getObjectIndex(state);
  const slot = new Map(plants.map((o, i) => [o.id, i] as const));
  for (let i = 0; i < plants.length; i++) {
    const at = plants[i]!.position;
    for (const { obj } of entriesNear(index, { x: at.x - 2, y: at.y - 2, w: 5, h: 5 })) {
      const j = slot.get(obj.id);
      if (j === undefined || j <= i) continue;
      const dx = Math.abs(at.x - plants[j]!.position.x);
      const dy = Math.abs(at.y - plants[j]!.position.y);
      if (Math.max(dx, dy) <= 2) { const ri = find(i), rj = find(j); if (ri !== rj) parent.set(ri, rj); }
    }
  }
  const groups = new Map<number, number[]>();
  plants.forEach((_, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(i); });
  const clusters: PlantingCluster[] = [];
  for (const members of groups.values()) {
    const xs = members.map((i) => plants[i]!.position.x);
    const ys = members.map((i) => plants[i]!.position.y);
    const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys);
    const counts = new Map<string, number>();
    for (const i of members) { const id = plants[i]!.catalogId; counts.set(id, (counts.get(id) ?? 0) + 1); }
    clusters.push({
      x1, y1, x2, y2,
      count: members.length,
      species: counts.size,
      commonest: Math.max(...counts.values()),
      groundcover: members.filter((i) => roleOf(plants[i]!) === 'groundcover').length,
      lattice: [2, 3].some((p) => members.every((i) => (plants[i]!.position.x - x1) % p === 0 && (plants[i]!.position.y - y1) % p === 0)),
    });
  }
  return { clusters, plants: plants.length };
}

/** The unlocked plants counted by the map's quarter they stand in (north-west, north-east,
 *  south-west, south-east), and their total. */
export function plantingSpread(state: GridState): { quarters: [number, number, number, number]; total: number } {
  const { width, height } = state.template;
  const quarters: [number, number, number, number] = [0, 0, 0, 0];
  let total = 0;
  for (const o of state.objects.values()) {
    if (o.locked || !isDecoration(o)) continue;
    total++;
    quarters[(o.position.y >= height / 2 ? 2 : 0) + (o.position.x >= width / 2 ? 1 : 0)]!++;
  }
  return { quarters, total };
}
