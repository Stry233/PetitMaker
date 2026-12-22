/**
 * The most fish shadows a planet can hold at once. A shadow takes its own 3x3, so two shadows stand at
 * least 3 tiles apart (diagonals count), whatever their water type. Each location holds 5 at most, and
 * river water holds 5 per layer: layer 1, layer 2, and layer 3 and up. The golden shadow is not counted.
 *
 * Water more than two tiles apart cannot block each other, so each such group of tiles is solved on its
 * own: which mixes of locations it can hold at once. The groups' mixes are then added under the limits
 * for the best total. A group's answer is remembered, so an edit only solves the water it changed.
 */
import { fishTagAt, type SpawnReading } from './spawn-reading';

export const FISH_PER_LOCATION = 5;
/** River water counts per layer: 1, 2, and 3 or higher. */
export const RIVER_LAYERS = 3;
/** Search steps before settling for the best found, so a freak shape can never stall an edit. */
const SEARCH_BUDGET = 200_000;

export interface FishCounts {
  river: number;
  waterfall: number;
  'lake-low': number;
  'lake-high': number;
}

const BUCKETS = RIVER_LAYERS + 3;

/** The bucket a fish tile counts in: a river layer, or one of the other locations. */
function bucketOf(r: SpawnReading, x: number, y: number): number | null {
  const tag = fishTagAt(r, x, y);
  if (tag === null) return null;
  if (tag === 'river') return Math.min(RIVER_LAYERS - 1, Math.max(0, r.masks.elev[y * r.W + x]!));
  return tag === 'waterfall' ? RIVER_LAYERS : tag === 'lake-low' ? RIVER_LAYERS + 1 : RIVER_LAYERS + 2;
}

type Tile = { x: number; y: number; b: number };
/** How many shadows of each bucket. */
type Mix = number[];

/** Solved groups, by their tiles' shape; the oldest is dropped past the limit. */
const solved = new Map<string, Mix[]>();
const REMEMBERED = 600;

/** The fish tiles, grouped so that no tile of one group is within 2 of a tile of another. */
function groups(r: SpawnReading): Tile[][] {
  const at = new Int8Array(r.W * r.H).fill(-1);
  for (let y = 0; y < r.H; y++) for (let x = 0; x < r.W; x++) at[y * r.W + x] = bucketOf(r, x, y) ?? -1;
  const out: Tile[][] = [];
  const stack: number[] = [];
  for (let start = 0; start < at.length; start++) {
    if (at[start]! < 0) continue;
    const group: Tile[] = [];
    const take = (i: number) => {
      group.push({ x: i % r.W, y: (i / r.W) | 0, b: at[i]! });
      at[i] = -1;
      stack.push(i);
    };
    take(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % r.W, y = (i / r.W) | 0;
      for (let ny = Math.max(0, y - 2); ny <= Math.min(r.H - 1, y + 2); ny++) {
        for (let nx = Math.max(0, x - 2); nx <= Math.min(r.W - 1, x + 2); nx++) if (at[ny * r.W + nx]! >= 0) take(ny * r.W + nx);
      }
    }
    out.push(group);
  }
  return out;
}

/** Whether `tiles` can hold `want` shadows of each bucket at once, at least 3 apart. */
function fits(tiles: readonly Tile[], W: number, H: number, want: Mix): boolean {
  const left = want.slice();
  let need = left.reduce((a, b) => a + b, 0);
  const list = tiles.filter((t) => want[t.b]! > 0);
  const blocked = new Uint8Array(W * H);
  const block = (t: Tile, by: 1 | -1) => {
    for (let y = Math.max(0, t.y - 2); y <= Math.min(H - 1, t.y + 2); y++) {
      for (let x = Math.max(0, t.x - 2); x <= Math.min(W - 1, t.x + 2); x++) blocked[y * W + x]! += by;
    }
  };
  const open = (t: Tile) => left[t.b]! > 0 && blocked[t.y * W + t.x] === 0;
  let steps = 0;

  /** No 3x3 block holds two shadows, so the open tiles' blocks bound what can still be placed. */
  const possible = (from: number): boolean => {
    const seen = left.map(() => new Set<number>());
    const all = new Set<number>();
    let gain = 0;
    for (let i = from; i < list.length; i++) {
      const t = list[i]!;
      if (!open(t)) continue;
      const key = ((t.y / 3) | 0) * W + ((t.x / 3) | 0), mine = seen[t.b]!;
      all.add(key);
      if (!mine.has(key) && mine.size < left[t.b]!) { mine.add(key); gain++; }
      if (gain >= need && all.size >= need) return true;
    }
    return false;
  };

  const place = (from: number): boolean => {
    if (need === 0) return true;
    for (let i = from; i < list.length; i++) {
      const t = list[i]!;
      if (!open(t)) continue;
      if (steps++ > SEARCH_BUDGET || !possible(i)) return false;
      block(t, 1); left[t.b]!--; need--;
      const done = place(i + 1);
      block(t, -1); left[t.b]!++; need++;
      if (done) return true;
    }
    return false;
  };
  return place(0);
}

const covers = (a: Mix, b: Mix): boolean => a.every((n, i) => n >= b[i]!);
/** The mixes no other mix holds all of. */
function frontier(mixes: readonly Mix[]): Mix[] {
  const total = (m: Mix) => m.reduce((a, b) => a + b, 0);
  const out: Mix[] = [];
  for (const m of [...mixes].sort((a, b) => total(b) - total(a))) if (!out.some((o) => covers(o, m))) out.push(m);
  return out;
}

/** The largest mixes one group can hold, shapes solved once and remembered. */
function mixesOf(group: readonly Tile[]): Mix[] {
  const x0 = group.reduce((m, t) => Math.min(m, t.x), Infinity);
  const y0 = group.reduce((m, t) => Math.min(m, t.y), Infinity);
  // Shift to the group's own corner, so the same water anywhere on the map is one shape.
  const tiles = group.map((t) => ({ x: t.x - x0, y: t.y - y0, b: t.b })).sort((a, b) => a.y - b.y || a.x - b.x);
  const key = tiles.map((t) => `${t.x},${t.y},${t.b}`).join(';');
  const known = solved.get(key);
  if (known) return known;

  const W = tiles.reduce((m, t) => Math.max(m, t.x), 0) + 1, H = tiles.reduce((m, t) => Math.max(m, t.y), 0) + 1;
  const present = [...new Set(tiles.map((t) => t.b))].sort((a, b) => a - b);
  const only = (b: number, n: number): Mix => Array.from({ length: BUCKETS }, (_, i) => (i === b ? n : 0));
  // The most each location holds alone here.
  const most = Array.from({ length: BUCKETS }, () => 0);
  for (const b of present) while (most[b]! < FISH_PER_LOCATION && fits(tiles, W, H, only(b, most[b]! + 1))) most[b]!++;

  let found: Mix[];
  if (present.length === 1 || fits(tiles, W, H, most)) {
    found = [most];
  } else {
    let mixes: Mix[] = [only(present[0]!, 0)];
    for (const b of present) {
      mixes = mixes.flatMap((m) => Array.from({ length: most[b]! + 1 }, (_, n) => m.map((v, i) => (i === b ? n : v))));
    }
    const total = (m: Mix) => m.reduce((a, b) => a + b, 0);
    found = [];
    const failed: Mix[] = [];
    // Largest first: a mix inside one that fits needs no search, nor one holding a mix that failed.
    for (const m of mixes.sort((a, b) => total(b) - total(a))) {
      if (found.some((f) => covers(f, m)) || failed.some((f) => covers(m, f))) continue;
      if (fits(tiles, W, H, m)) found.push(m);
      else failed.push(m);
    }
  }
  if (solved.size >= REMEMBERED) solved.delete(solved.keys().next().value!);
  solved.set(key, found);
  return found;
}

export function countFish(r: SpawnReading): FishCounts {
  let mixes: Mix[] = [Array.from({ length: BUCKETS }, () => 0)];
  for (const group of groups(r)) {
    const here = mixesOf(group);
    const seen = new Map<string, Mix>();
    for (const have of mixes) for (const add of here) {
      const sum = have.map((n, i) => Math.min(FISH_PER_LOCATION, n + add[i]!));
      seen.set(sum.join(), sum);
    }
    mixes = frontier([...seen.values()]);
  }
  const total = (m: Mix) => m.reduce((a, b) => a + b, 0);
  const best = mixes.reduce((a, b) => (total(b) > total(a) ? b : a));
  return {
    river: best.slice(0, RIVER_LAYERS).reduce((a, b) => a + b, 0),
    waterfall: best[RIVER_LAYERS]!,
    'lake-low': best[RIVER_LAYERS + 1]!,
    'lake-high': best[RIVER_LAYERS + 2]!,
  };
}
