/**
 * Each water tile's spawn class, and whether a fish can spawn on it. A fish needs a tile whose eight
 * neighbours are water on its own layer, two to four tiles from the shore. One class per tile: waterfall
 * within reach of where a fall lands, else lake inside a large enough block, else river.
 */
import type { MapMasks } from '../reading/masks';

export interface WaterParams {
  shoreMin: number;
  shoreMax: number;
  /** Side of the same-level water block a lake needs. */
  lakeSide: number;
  /** Elevations 0..this are a low lake. */
  lowMaxLevel: number;
  /** Water pouring onto water this much lower makes a waterfall. */
  fallDrop: number;
  /** Water within this many steps (4-direction) of where a fall lands reads as waterfall water. */
  fallReach: number;
}

export const DEFAULT_WATER_PARAMS: WaterParams = { shoreMin: 2, shoreMax: 4, lakeSide: 6, lowMaxLevel: 1, fallDrop: 1, fallReach: 2 };

export type WaterClass = 'lake-low' | 'lake-high' | 'river' | 'waterfall';
export const WATER_CLASSES: readonly WaterClass[] = ['waterfall', 'lake-high', 'lake-low', 'river'];

const NONE = 255;
const CLASS_CODE: Record<WaterClass, number> = { waterfall: 0, 'lake-high': 1, 'lake-low': 2, river: 3 };

export interface WaterReading {
  /** Per tile: an index into WATER_CLASSES, or 255 for a tile that is not water. */
  cls: Uint8Array;
  /** Per tile: 1 where the tile is in the shore window (a fish can spawn on it). */
  inWindow: Uint8Array;
  /** Per tile: steps to the nearest non-water cell, 0 for a non-water cell. */
  shore: Uint16Array;
}

export const classOfCode = (code: number): WaterClass | null => (code === NONE ? null : WATER_CLASSES[code]!);

/**
 * Steps (8-direction, diagonals count) from each water tile to the nearest cell that is not water at
 * its own level: land, or water on another layer (the air below a lip, a cliff face). A water tile
 * touching such a cell is 1 step away; 0 on a non-water cell.
 */
function shoreDistance(m: MapMasks): Uint16Array {
  const { W, H } = m;
  const dist = new Uint16Array(W * H).fill(0xffff);
  const queue = new Int32Array(W * H);
  let head = 0, tail = 0;
  for (let i = 0; i < W * H; i++) if (!m.water[i]) { dist[i] = 0; queue[tail++] = i; }
  // Water touching water of another layer starts at 1, queued after every 0 so the order stays by distance.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!m.water[i]) continue;
    let stepped = false;
    for (let dy = -1; dy <= 1 && !stepped; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (m.water[j] && m.elev[j] !== m.elev[i]) { stepped = true; break; }
    }
    if (stepped) { dist[i] = 1; queue[tail++] = i; }
  }
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % W, y = (i / W) | 0;
    const next = dist[i]! + 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (dist[j] === 0xffff) { dist[j] = next; queue[tail++] = j; }
    }
  }
  return dist;
}

/** Tiles inside some `side` x `side` block of water at one level, in one pass (run lengths, then a 2D difference array). */
function lakeCover(m: MapMasks, side: number): Uint8Array {
  const { W, H } = m;
  const key = (i: number): number => (m.water[i] ? m.elev[i]! : -1);
  // right[i]: how many cells from i rightward are water at i's own level.
  const right = new Int16Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      if (key(i) < 0) continue;
      right[i] = x < W - 1 && key(i + 1) === key(i) ? right[i + 1]! + 1 : 1;
    }
  }
  // down[i]: how many rows from i downward have a run of `side` at the same level in column x.
  const down = new Int16Array(W * H);
  for (let y = H - 1; y >= 0; y--) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (key(i) < 0 || right[i]! < side) continue;
      down[i] = y < H - 1 && down[i + W]! > 0 && key(i + W) === key(i) ? down[i + W]! + 1 : 1;
    }
  }
  const diff = new Int32Array((W + 1) * (H + 1));
  const at = (x: number, y: number) => y * (W + 1) + x;
  for (let y = 0; y + side <= H; y++) {
    for (let x = 0; x + side <= W; x++) {
      if (down[y * W + x]! < side) continue;
      diff[at(x, y)]!++; diff[at(x + side, y)]!--; diff[at(x, y + side)]!--; diff[at(x + side, y + side)]!++;
    }
  }
  const cover = new Uint8Array(W * H);
  const col = new Int32Array(W + 1);
  for (let y = 0; y < H; y++) {
    let acc = 0;
    for (let x = 0; x < W; x++) {
      col[x] = (col[x] ?? 0) + diff[at(x, y)]!;
      acc += col[x]!;
      if (acc > 0) cover[y * W + x] = 1;
    }
  }
  return cover;
}

export function readWater(m: MapMasks, p: WaterParams = DEFAULT_WATER_PARAMS): WaterReading {
  const { W, H } = m;
  const shore = shoreDistance(m);
  const cover = lakeCover(m, p.lakeSide);
  // A fall lands on a water cell that neighbouring water stands `fallDrop` or more above. Reach runs from
  // the landing over water at its own layer, so the water above the fall is not waterfall water.
  const source = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!m.water[i]) continue;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (m.water[j] && m.elev[i]! - m.elev[j]! >= p.fallDrop) source[j] = 1;
    }
  }
  const near = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!source[y * W + x]) continue;
    const level = m.elev[y * W + x]!;
    for (let dy = -p.fallReach; dy <= p.fallReach; dy++) for (let dx = -p.fallReach; dx <= p.fallReach; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > p.fallReach) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (m.water[j] && m.elev[j] === level) near[j] = 1;
    }
  }
  const cls = new Uint8Array(W * H).fill(NONE);
  const inWindow = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!m.water[i]) continue;
      const level = m.elev[i]!;
      cls[i] = CLASS_CODE[near[i] ? 'waterfall' : cover[i] ? (level <= p.lowMaxLevel ? 'lake-low' : 'lake-high') : 'river'];
      inWindow[i] = shore[i]! >= p.shoreMin && shore[i]! <= p.shoreMax ? 1 : 0;
    }
  }
  return { cls, inWindow, shore };
}
