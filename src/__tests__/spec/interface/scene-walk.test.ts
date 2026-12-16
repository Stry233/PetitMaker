/** Walking the map in the 3D view's photo and play views: what the character stands on, what
 *  stops it, the crossings it takes, the water it jumps and where a teleport lands. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { TerrainType, rect, world, type SpecWorld } from '../_world';
import { plateau } from '../editing/_editing';
import type { MacroCoord } from '../../../core/model/types';
import { CHARACTER } from '../../../core/game/profile';
import { makeRng } from '../../../core/base/rng';
import { RUN_FACTOR } from '../../../view/interaction/use-view-shortcuts';
import { settleEntry, walkedIn } from '../../../view/map3d/geometry/walk/scene-view-rules';
import type { Place, WalkWorld } from '../../../view/map3d/geometry/walk/walk';
import { box, footprint, pointOf, standing, treeShape, walked, walkingWorld, type Drawn } from './_walk';

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });
const east = [1, 0] as const, west = [-1, 0] as const, south = [0, 1] as const, north = [0, -1] as const;
/** How far `to` lies from `from` along heading `dir`, in cells. */
const ahead = (from: Place, to: Place, [dx, dz]: readonly [number, number]): number => (to.x - from.x) * dx + (to.z - from.z) * dz;
/** The height of the ground at the middle of terrain cell `c`. */
const groundOf = (walk: WalkWorld, w: SpecWorld, c: MacroCoord): number => { const p = pointOf(w, c); return walk.groundAt(p.x, p.z)!.h; };

/** Open ground with room for a scene, its top-left terrain cell. */
const ground = (w: SpecWorld): MacroCoord => w.openGround(30, 22, 3);

/** A river `wide` cells across running east to west, its north bank's first wet row at `at.y`. */
function river(w: SpecWorld, at: MacroCoord, wide: number, long = 12): void {
  expect(w.stroke(rect(at, long, wide), TerrainType.Water, 0).ok).toBe(true);
}

describe('running', () => {
  /** A run of `cells` from `from`, in frames as long as a frame may be: the longest steps the view takes. */
  const ran = (walk: WalkWorld, from: Place, dir: readonly [number, number], cells: number): { at: Place; jumps: number } => {
    const stride = walkedIn(100) * RUN_FACTOR;
    let at = from, jumps = 0;
    for (let gone = 0; gone < cells; gone += stride) {
      const step = walk.walk(at, dir[0], dir[1], stride);
      at = step.at;
      if (step.jump) { at = step.jump; jumps++; }
    }
    return { at, jumps };
  };

  spec('UI-111', 'a run into a cliff stops at it, where a walk stops', () => {
    const w = world();
    const at = ground(w);
    plateau(w, shift(at, 12, 0), 6, 16, 2);
    const walk = walkingWorld(w);
    const from = standing(walk, w, shift(at, 4, 8));
    const walking = walked(walk, from, east, 30).at, running = ran(walk, from, east, 30).at;
    expect(running.y).toBeCloseTo(from.y, 5);
    expect(running.x).toBeCloseTo(walking.x, 0);
    expect(running.x).toBeLessThan(pointOf(w, shift(at, 12, 8), 0).x);
  });

  spec('UI-111', 'a run hops a step of one layer up and down, and stops at one of two', () => {
    const w = world();
    const at = ground(w);
    plateau(w, shift(at, 8, 2), 6, 6, 1);
    plateau(w, shift(at, 20, 2), 6, 6, 2);
    const walk = walkingWorld(w);
    const low = standing(walk, w, shift(at, 4, 5));
    const up = ran(walk, low, east, 6).at;
    expect(up.y).toBeCloseTo(groundOf(walk, w, shift(at, 10, 5)), 5);
    const down = ran(walk, up, west, 8).at;
    expect(down.y).toBeCloseTo(low.y, 5);
    const before = standing(walk, w, shift(at, 16, 5));
    const stopped = ran(walk, before, east, 12).at;
    expect(stopped.y).toBeCloseTo(before.y, 5);
    expect(stopped.x).toBeLessThan(pointOf(w, shift(at, 20, 5), 0).x);
  });

  spec('UI-114', 'a run jumps only the water a walk jumps', () => {
    for (const [wide, jumps] of [[CHARACTER.waterJump, 1], [CHARACTER.waterJump + 2, 0]] as const) {
      const w = world();
      const at = ground(w);
      river(w, shift(at, 2, 8), wide, 20);
      const walk = walkingWorld(w);
      const from = standing(walk, w, shift(at, 10, 4));
      const run = ran(walk, from, south, 30);
      expect(run.jumps, `${wide} cells of water`).toBe(jumps);
      expect(walk.groundAt(run.at.x, run.at.z)?.wet, `${wide} cells of water`).toBe(false);
      expect(run.at.z > pointOf(w, shift(at, 10, 8 + wide), 0, 0).z, `${wide} cells of water`).toBe(jumps === 1);
    }
  });
});

describe('walking the ground', () => {
  spec('UI-111', 'walks level ground at the walking speed, the way it is headed', () => {
    const w = world();
    const at = ground(w);
    const walk = walkingWorld(w);
    const from = standing(walk, w, shift(at, 5, 5));
    const { at: to } = walked(walk, from, east, 6);
    expect(ahead(from, to, east)).toBeCloseTo(6, 0);
    expect(to.z).toBeCloseTo(from.z, 5);
    expect(to.y).toBeCloseTo(from.y, 5);
  });

  spec('UI-111', 'hops onto ground one layer up and down from it, and stops at ground two layers up', () => {
    const w = world();
    const at = ground(w);
    plateau(w, shift(at, 8, 2), 6, 6, 1);
    plateau(w, shift(at, 20, 2), 6, 6, 2);
    const walk = walkingWorld(w);
    const low = standing(walk, w, shift(at, 5, 5));
    const up = walked(walk, low, east, 5).at;
    expect(up.y).toBeCloseTo(groundOf(walk, w, shift(at, 10, 5)), 5);
    expect(up.y).toBeGreaterThan(low.y + 0.5);
    const down = walked(walk, up, west, 5).at;
    expect(down.y).toBeCloseTo(low.y, 5);
    const before = standing(walk, w, shift(at, 17, 5));
    const stopped = walked(walk, before, east, 5).at;
    expect(stopped.y).toBeCloseTo(before.y, 5);
    expect(ahead(before, stopped, east)).toBeLessThan(3);
  });

  spec('UI-111', 'slides along a cliff it walks into at a slant', () => {
    const w = world();
    const at = ground(w);
    plateau(w, shift(at, 12, 0), 6, 16, 2);
    const walk = walkingWorld(w);
    const from = standing(walk, w, shift(at, 9, 3));
    const { at: to } = walked(walk, from, [1, 1], 8);
    expect(to.y).toBeCloseTo(from.y, 5);
    expect(to.x - from.x).toBeLessThan(3);
    expect(to.z - from.z).toBeGreaterThan(4);
  });

  spec('UI-111', 'stops at the sea and never leaves the map', () => {
    const w = world();
    const at = ground(w);
    const walk = walkingWorld(w);
    const from = standing(walk, w, shift(at, 5, 5));
    for (const dir of [east, west, south, north]) {
      const { at: to, jumps } = walked(walk, from, dir, 400);
      expect(jumps).toBe(0);
      expect(walk.groundAt(to.x, to.z)?.wet).toBe(false);
      expect(walk.standAt(to.x, to.z, to.y)).not.toBeNull();
    }
  });

  spec('UI-111', 'wherever a walk goes, the character stands on dry ground it could get onto, a hop at a time', () => {
    const w = world();
    const at = ground(w);
    plateau(w, shift(at, 6, 2), 5, 5, 1);
    plateau(w, shift(at, 14, 2), 5, 5, 2);
    river(w, shift(at, 2, 10), 2, 24);
    river(w, shift(at, 2, 15), 6, 24);
    const walk = walkingWorld(w);
    const rng = makeRng(20261214);
    let here = standing(walk, w, shift(at, 3, 6));
    for (let leg = 0; leg < 300; leg++) {
      const a = rng.range(0, Math.PI * 2);
      const { path } = walked(walk, here, [Math.cos(a), Math.sin(a)], rng.range(0.5, 6));
      for (let i = 1; i < path.length; i++) {
        const p = path[i]!, was = path[i - 1]!;
        expect(walk.groundAt(p.x, p.z)?.wet, `leg ${leg}`).toBe(false);
        expect(walk.standAt(p.x, p.z, p.y)?.y, `leg ${leg}`).toBeCloseTo(p.y, 6);
        expect(Math.abs(p.y - was.y), `leg ${leg}`).toBeLessThanOrEqual(CHARACTER.hop + 1e-6);
      }
      here = path[path.length - 1]!;
    }
  });
});

describe('what stops a walk', () => {
  const TREE = 'tree-apple', WALL = 'outdoor-stone-garden-basic-wall', KERB = 'outdoor-rustic-wooden-fence', FLOWER = 'flower-adonis-red', SLAB = 'building-bamboo-cabin';
  /** A tree as a thin trunk under a wide canopy, a wall as a block, a kerb as a low step, a slab as
   *  a platform most of a layer high, and a flower as a block as tall as a wall. */
  const drawn: Drawn = (obj, at) => {
    const { minX, maxX, minZ, maxZ, ground: g } = at;
    if (obj.catalogId === TREE) return treeShape(at);
    if (obj.catalogId === KERB) return [box([minX, g, minZ], [maxX, g + 0.3, maxZ])];
    if (obj.catalogId === SLAB) return [box([minX, g, minZ], [maxX, g + 0.9, maxZ])];
    return [box([minX, g, minZ], [maxX, g + 2, maxZ])];
  };
  /** The middle of the placed object `id`, in the world, on the ground. */
  const middleOf = (w: SpecWorld, id: string): Place => { const f = footprint(w, id); return { x: f.midX, y: f.ground, z: f.midZ }; };
  /** A character standing `cells` west of the placed object `id`, `aside` cells south of its middle row. */
  const westOf = (w: SpecWorld, walk: WalkWorld, id: string, cells: number, aside = 0): Place => {
    const mid = middleOf(w, id), x = mid.x - cells, z = mid.z + aside;
    const floor = walk.standFresh(x, z);
    if (!floor) throw new Error('a character cannot stand there');
    return { x, y: floor.y, z };
  };

  spec('UI-112', 'a trunk stops the character and the canopy over it does not', () => {
    const w = world();
    const at = ground(w);
    const tree = w.place(TREE, at.x + 10, at.y + 5);
    expect(tree.ok).toBe(true);
    const walk = walkingWorld(w, drawn);
    const into = westOf(w, walk, tree.id!, 3);
    expect(ahead(into, walked(walk, into, east, 6).at, east)).toBeLessThan(3);
    const beside = westOf(w, walk, tree.id!, 3, 1);
    expect(ahead(beside, walked(walk, beside, east, 6).at, east)).toBeCloseTo(6, 0);
  });

  spec('UI-112', 'a gap between two walls lets the character through and the walls do not', () => {
    const w = world();
    const at = ground(w);
    const walls = [0, 1, 3, 4].map((dy) => w.place(WALL, at.x + 10, at.y + 4 + dy));
    expect(walls.every((o) => o.ok)).toBe(true);
    const walk = walkingWorld(w, drawn);
    const gap = westOf(w, walk, walls[1]!.id!, 3, 1);
    expect(ahead(gap, walked(walk, gap, east, 6).at, east)).toBeCloseTo(6, 0);
    const wall = westOf(w, walk, walls[1]!.id!, 3);
    expect(ahead(wall, walked(walk, wall, east, 6).at, east)).toBeLessThan(3);
  });

  spec('UI-112', 'walks through ground cover, however it is drawn', () => {
    const w = world();
    const at = ground(w);
    const flower = w.place(FLOWER, at.x + 10, at.y + 5);
    expect(flower.ok).toBe(true);
    const walk = walkingWorld(w, drawn);
    const from = westOf(w, walk, flower.id!, 3);
    const { at: to } = walked(walk, from, east, 6);
    expect(ahead(from, to, east)).toBeCloseTo(6, 0);
    expect(to.y).toBeCloseTo(from.y, 5);
  });

  spec('UI-112', 'walks onto a low step and off it again', () => {
    const w = world();
    const at = ground(w);
    const kerb = w.place(KERB, at.x + 10, at.y + 5);
    expect(kerb.ok).toBe(true);
    const walk = walkingWorld(w, drawn);
    const from = westOf(w, walk, kerb.id!, 3);
    const { at: to, path } = walked(walk, from, east, 6);
    expect(ahead(from, to, east)).toBeCloseTo(6, 0);
    expect(Math.max(...path.map((p) => p.y)) - from.y).toBeCloseTo(0.3, 5);
    expect(to.y).toBeCloseTo(from.y, 5);
  });

  spec('UI-112', 'comes down from the edge of something it stands on, a hop or less below', () => {
    const w = world();
    const at = ground(w);
    const slab = w.place(SLAB, at.x + 10, at.y + 5);
    expect(slab.ok).toBe(true);
    const walk = walkingWorld(w, drawn);
    const mid = middleOf(w, slab.id!);
    const top: Place = { x: mid.x, y: mid.y + 0.9, z: mid.z };
    expect(walk.standAt(top.x, top.z, top.y)?.y).toBeCloseTo(top.y, 5);
    const { at: to } = walked(walk, top, east, 8);
    expect(to.y).toBeCloseTo(mid.y, 5);
    expect(ahead(top, to, east)).toBeGreaterThan(7);
    // From the ground it is a wall: a hop takes the character onto ground, never onto an object.
    const from = westOf(w, walk, slab.id!, 6);
    expect(walked(walk, from, east, 8).at.y).toBeCloseTo(from.y, 5);
  });
});

describe('ramps and bridges', () => {
  /** A terrace one layer up with a ramp down its south side; the ramp's cells and both ends. */
  function ramped(): { w: SpecWorld; walk: WalkWorld; foot: Place; head: Place; mid: Place; level: number } {
    const w = world();
    const at = ground(w);
    expect(w.stroke(rect(at, 6, 6), TerrainType.Mountain, 1).ok).toBe(true);
    const ramp = w.place('ramp-grassy', at.x + 2, at.y + 6);
    expect(ramp.ok).toBe(true);
    const walk = walkingWorld(w), fp = footprint(w, ramp.id!);
    const stand = (x: number, z: number): Place => ({ x, y: walk.standFresh(x, z)!.y, z });
    const level = walk.groundAt(fp.midX, fp.minZ - 1.5)!.h;
    return { w, walk, foot: stand(fp.midX, fp.maxZ + 1.2), head: stand(fp.midX, fp.minZ - 1.2), mid: { x: fp.midX, y: 0, z: fp.midZ }, level };
  }

  spec('UI-113', 'walks a ramp from its foot to its head without a hop, and back down', () => {
    const { walk, foot, head, level } = ramped();
    const { at: up, path } = walked(walk, foot, north, ahead(foot, head, north) + 0.5);
    expect(up.y).toBeCloseTo(level, 5);
    for (let i = 1; i < path.length; i++) expect(Math.abs(path[i]!.y - path[i - 1]!.y)).toBeLessThan(CHARACTER.step);
    expect(walked(walk, up, south, ahead(foot, head, north) + 0.5).at.y).toBeCloseTo(foot.y, 5);
  });

  spec('UI-113', 'neither leaves a ramp over its side nor gets onto it from beside it', () => {
    const { walk, foot, mid } = ramped();
    const half = walked(walk, foot, north, 2.2).at;
    expect(half.y).toBeGreaterThan(foot.y + 0.2);
    for (const side of [east, west]) {
      const { at: to } = walked(walk, half, side, 4);
      expect(Math.abs(to.x - mid.x)).toBeLessThan(1.5);
      expect(walk.floorFrom(to.x, to.z, to.y)?.deck).not.toBeNull();
    }
    const beside: Place = { x: mid.x - 3, y: foot.y, z: mid.z };
    expect(walk.standAt(beside.x, beside.z, beside.y)).not.toBeNull();
    const { at: stopped } = walked(walk, beside, east, 4);
    expect(stopped.y).toBeCloseTo(foot.y, 5);
    expect(stopped.x).toBeLessThan(mid.x - 0.5);
  });

  /** Two banks one layer up with four cells of water between them and a bridge across. */
  function bridged(): { walk: WalkWorld; from: Place; mid: Place; span: number } {
    const w = world();
    const at = ground(w);
    plateau(w, at, 4, 6, 1);
    plateau(w, shift(at, 8, 0), 4, 6, 1);
    river(w, shift(at, 4, 0), 6, 4);
    const bridge = w.place('bridge-iron', at.x + 5, at.y + 2);
    expect(bridge.ok).toBe(true);
    const walk = walkingWorld(w), fp = footprint(w, bridge.id!);
    const from: Place = { x: fp.minX - 1.2, y: walk.standFresh(fp.minX - 1.2, fp.midZ)!.y, z: fp.midZ };
    return { walk, from, mid: { x: fp.midX, y: from.y, z: fp.midZ }, span: fp.maxX - fp.minX };
  }

  spec('UI-113', 'walks a bridge over water from bank to bank without a jump', () => {
    const { walk, from, span } = bridged();
    const { at: to, jumps, path } = walked(walk, from, east, span + 2.4);
    expect(jumps).toBe(0);
    expect(ahead(from, to, east)).toBeCloseTo(span + 2.4, 0);
    expect(to.y).toBeCloseTo(from.y, 5);
    for (const p of path) expect(Math.abs(p.y - from.y)).toBeLessThan(0.5);
  });

  spec('UI-113', 'never leaves a bridge over its side, into the water or over it', () => {
    const { walk, from, mid, span } = bridged();
    const onDeck = walked(walk, from, east, span / 2 + 1.2).at;
    for (const side of [south, north]) {
      const { at: to, jumps } = walked(walk, onDeck, side, 5);
      expect(jumps).toBe(0);
      expect(Math.abs(to.z - mid.z)).toBeLessThan(1.5);
    }
  });
});

describe('jumping water', () => {
  /** A character two cells north of a river `wide` cells across, and how a walk south over it ends. */
  function crossing(wide: number, dir: readonly [number, number] = south): { from: Place; to: Place; jumps: number; walk: WalkWorld } {
    const w = world();
    const at = ground(w);
    river(w, shift(at, 0, 8), wide, 30);
    const walk = walkingWorld(w);
    const from = standing(walk, w, shift(at, 6, 5));
    const { at: to, jumps } = walked(walk, from, dir, wide + 12);
    return { from, to, jumps, walk };
  }

  spec('UI-114', 'jumps water of one to five cells and lands on the far bank', () => {
    for (const wide of [1, 3, 5]) {
      const { from, to, jumps } = crossing(wide);
      expect(jumps, `${wide} cells`).toBe(1);
      expect(ahead(from, to, south), `${wide} cells`).toBeGreaterThan(wide + 3);
    }
  });

  spec('UI-114', 'stops on the bank of water six cells across', () => {
    const { from, to, jumps, walk } = crossing(6);
    expect(jumps).toBe(0);
    expect(ahead(from, to, south)).toBeLessThan(3.5);
    expect(walk.groundAt(to.x, to.z)?.wet).toBe(false);
  });

  spec('UI-114', 'counts a slanted crossing by its own length', () => {
    // Three cells of water crossed at 45 degrees are a little over four along the heading; four are near six.
    expect(crossing(3, [1, 1]).jumps).toBe(1);
    expect(crossing(4, [1, 1]).jumps).toBe(0);
  });

  spec('UI-114', 'does not jump to a far side it cannot stand on', () => {
    const w = world();
    const at = ground(w);
    river(w, shift(at, 0, 8), 3, 30);
    plateau(w, shift(at, 0, 11), 30, 4, 2);
    const walk = walkingWorld(w);
    const from = standing(walk, w, shift(at, 6, 5));
    const { at: to, jumps } = walked(walk, from, south, 10);
    expect(jumps).toBe(0);
    expect(ahead(from, to, south)).toBeLessThan(3.5);
  });
});

describe('a house', () => {
  const HOUSE = 'building-bamboo-cabin';
  /** A house as four thin walls under a roof, empty inside as a model's faces leave it. */
  const drawn: Drawn = (_obj, { minX, maxX, minZ, maxZ, ground: g }) => [
    box([minX, g, minZ], [maxX, g + 2.4, minZ + 0.2]), box([minX, g, maxZ - 0.2], [maxX, g + 2.4, maxZ]),
    box([minX, g, minZ], [minX + 0.2, g + 2.4, maxZ]), box([maxX - 0.2, g, minZ], [maxX, g + 2.4, maxZ]),
    box([minX, g + 2.4, minZ], [maxX, g + 2.8, maxZ]),
  ];

  spec('UI-110', 'a view asked for inside a house stands outside it, and a teleport does not land in it', () => {
    const w = world();
    const at = ground(w);
    const house = w.place(HOUSE, at.x + 10, at.y + 8);
    expect(house.ok).toBe(true);
    const walk = walkingWorld(w, drawn, (obj) => obj.id === house.id);
    const fp = footprint(w, house.id!);
    expect(walk.landingAt(fp.midX, fp.midZ)).toBeNull();
    const stood = walk.nearestStand(fp.midX, fp.midZ);
    expect(stood.x < fp.minX || stood.x > fp.maxX || stood.z < fp.minZ || stood.z > fp.maxZ).toBe(true);
    expect(walk.standAt(stood.x, stood.z, stood.y)).not.toBeNull();
    // Its walls stop a walk from outside.
    const from: Place = { x: fp.minX - 3, y: fp.ground, z: fp.midZ };
    expect(walked(walk, from, east, 8).at.x).toBeLessThan(fp.minX);
  });

  spec('UI-110', 'the play view opens with its camera out from under the roof of the place stood on', () => {
    const w = world();
    const at = ground(w);
    const plaza = w.place(HOUSE, at.x + 10, at.y + 8);
    expect(plaza.ok).toBe(true);
    // A plaza: open paving on the east of its footprint, a house on the west of it.
    const walk = walkingWorld(w, (obj, f) => drawn(obj, { ...f, maxX: f.midX - 0.5 }), (obj) => obj.id === plaza.id);
    const fp = footprint(w, plaza.id!);
    const large = [{ minX: fp.minX, maxX: fp.maxX, minZ: fp.minZ, maxZ: fp.maxZ, minY: fp.ground, maxY: fp.ground + 2.8 }];
    const here: Place = { x: fp.maxX - 0.6, y: fp.ground, z: fp.midZ };
    expect(walk.standAt(here.x, here.z, here.y)).not.toBeNull();
    const cameraWest = -Math.PI / 2;
    const start = settleEntry(walk, large, 'play', here, cameraWest);
    expect(start.at).toEqual(here);
    expect(start.yaw).not.toBe(cameraWest);
    expect(settleEntry(walk, large, 'play', start.at, start.yaw)).toEqual(start);
  });
});

describe('where a teleport lands', () => {
  const TREE = 'tree-apple', WALL = 'outdoor-stone-garden-basic-wall', TABLE = 'building-bamboo-cabin';
  const drawn: Drawn = (obj, at) => {
    const { midZ, minX, maxX, minZ, maxZ, ground: g } = at;
    if (obj.catalogId === TREE) return treeShape(at);
    if (obj.catalogId === TABLE) return [box([minX, g, minZ], [maxX, g + 0.9, maxZ])];
    return [box([minX, g, midZ - 0.15], [maxX, g + 2, midZ + 0.15])];
  };

  spec('UI-115', 'lands on open ground and on the ground under a canopy, and nowhere on water, in a wall or on a table', () => {
    const w = world();
    const at = ground(w);
    const tree = w.place(TREE, at.x + 6, at.y + 4), wall = w.place(WALL, at.x + 12, at.y + 4), table = w.place(TABLE, at.x + 18, at.y + 4);
    expect([tree, wall, table].every((o) => o.ok)).toBe(true);
    river(w, shift(at, 0, 14), 3, 30);
    const walk = walkingWorld(w, drawn);
    const open = pointOf(w, shift(at, 3, 9));
    expect(walk.landingAt(open.x, open.z)?.y).toBeCloseTo(walk.groundAt(open.x, open.z)!.h, 5);
    const canopy = footprint(w, tree.id!);
    expect(walk.landingAt(canopy.midX + 1, canopy.midZ)?.y).toBeCloseTo(canopy.ground, 5);
    expect(walk.landingAt(canopy.midX, canopy.midZ)).toBeNull();
    const inWall = footprint(w, wall.id!);
    expect(walk.landingAt(inWall.midX, inWall.midZ)).toBeNull();
    const onTable = footprint(w, table.id!);
    expect(walk.landingAt(onTable.midX, onTable.midZ)).toBeNull();
    const water = pointOf(w, shift(at, 6, 15));
    expect(walk.landingAt(water.x, water.z)).toBeNull();
  });
});
