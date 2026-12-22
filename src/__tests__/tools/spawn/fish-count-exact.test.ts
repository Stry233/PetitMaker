/** The counter's answer against a plain exhaustive search, on random mixed layouts. */
import { expect, it } from 'vitest';
import { countFish } from '../../../tools/spawn/fish-count';
import { classBit, type SpawnReading } from '../../../tools/spawn/spawn-reading';
const TAGS = ['river', 'waterfall', 'lake-low', 'lake-high'] as const;
it('matches brute force on random mixed layouts', () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let k = 0; k < 300; k++) {
    const W = 14, H = 14;
    const mask = new Uint32Array(W * H), elev = new Int8Array(W * H);
    const tiles: { x: number; y: number; b: number }[] = [];
    for (let p = 0; p < 1 + rnd(4); p++) {
      const x0 = rnd(10), y0 = rnd(10), w = 1 + rnd(5), h = 1 + rnd(5), t = rnd(4), l = rnd(3);
      for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) {
        mask[y * W + x] = classBit(TAGS[t]!);
        elev[y * W + x] = l;
      }
    }
    for (let i = 0; i < W * H; i++) {
      if (!mask[i]) continue;
      const t = TAGS.findIndex((n) => mask[i] === classBit(n));
      tiles.push({ x: i % W, y: (i / W) | 0, b: t === 0 ? elev[i]! : t + 2 });
    }
    let best = 0;
    const count = [0, 0, 0, 0, 0, 0], picked: typeof tiles = [];
    const dfs = (from: number) => {
      best = Math.max(best, picked.length);
      for (let i = from; i < tiles.length; i++) {
        const t = tiles[i]!;
        if (count[t.b]! >= 5 || picked.some((o) => Math.max(Math.abs(o.x - t.x), Math.abs(o.y - t.y)) < 3)) continue;
        const blocks = new Set(tiles.slice(i).map((u) => `${(u.x / 3) | 0},${(u.y / 3) | 0}`)).size;
        if (picked.length + Math.min(blocks, 25) <= best) return;
        picked.push(t); count[t.b]!++; dfs(i + 1); picked.pop(); count[t.b]!--;
      }
    };
    dfs(0);
    const c = countFish({ W, H, mask, masks: { elev } } as unknown as SpawnReading);
    expect([k, c.river + c.waterfall + c['lake-low'] + c['lake-high']]).toEqual([k, best]);
  }
}, 80000);
