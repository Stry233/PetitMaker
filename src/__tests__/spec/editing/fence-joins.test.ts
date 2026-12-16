/** Fences of one item join the same fences on the eight cells around them, on the same layer: the
 *  shape each fence takes, read from where the fences stand. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world, type SpecWorld } from '../_world';
import { CANONICAL_ARMS, FENCE_SHAPES, JOIN, fencePose, type FencePose, type FenceShapeName, type JoinMask } from '../../../core/model/catalog/fence-joins';
import { fenceJoins, fencePoseOf, joinNeighbourIds, joinPreviewOf, type JoinPreview } from '../../../state/objects/fence-joins';
import { objectElevation } from '../../../state/objects/object-geometry';
import { ROTATIONS, type Rotation } from '../../../core/base/coords';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { modelYaw, objectSlotInstances } from '../../../view/map3d/geometry/objects/object-meshes';

const FENCE = 'decoration-darkwood-fence';
const OTHER_FENCE = 'decoration-hedge-fence';
const FLOWER = 'flower-rose';

/** Place `item` at (x, y), failing the test when the rules refuse it. */
function put(w: SpecWorld, x: number, y: number, opts: { item?: string; rotation?: Rotation } = {}): PlacedObject {
  const out = w.place(opts.item ?? FENCE, x, y, { rotation: opts.rotation });
  if (!out.ok) throw new Error(`refused at ${x},${y}: ${out.refusedBy.join(', ')}`);
  return w.object(out.id!)!;
}

const pose = (w: SpecWorld, o: PlacedObject) => fencePoseOf(w.state, o);
const shapeOf = (w: SpecWorld, o: PlacedObject) => fencePoseOf(w.state, o)?.shape;

/** Each join direction's cell offset, x east and y south. */
const OFFSETS: ReadonlyArray<readonly [bit: number, dx: number, dy: number]> = [
  [JOIN.N, 0, -1], [JOIN.E, 1, 0], [JOIN.S, 0, 1], [JOIN.W, -1, 0],
  [JOIN.NE, 1, -1], [JOIN.SE, 1, 1], [JOIN.SW, -1, 1], [JOIN.NW, -1, -1],
];

/** `mask` mirrored left to right, then turned clockwise on screen `turns` quarter turns, worked
 *  out on the offsets themselves. */
function placeArms(mask: JoinMask, { turns, mirror }: Pick<FencePose, 'turns' | 'mirror'>): JoinMask {
  let out = 0;
  for (const [bit, dx0, dy0] of OFFSETS) {
    if (!(mask & bit)) continue;
    let dx = mirror ? -dx0 : dx0, dy = dy0;
    for (let t = 0; t < turns; t++) [dx, dy] = [-dy, dx];
    out |= OFFSETS.find(([, x, y]) => x === dx && y === dy)![0];
  }
  return out;
}

const SIDE_CORNERS: ReadonlyArray<readonly [corner: number, a: number, b: number]> = [
  [JOIN.NE, JOIN.N, JOIN.E], [JOIN.SE, JOIN.S, JOIN.E], [JOIN.SW, JOIN.S, JOIN.W], [JOIN.NW, JOIN.N, JOIN.W],
];

/** Every non-empty join set a fence can have: no corner together with a side next to it. */
const JOIN_SETS = Array.from({ length: 255 }, (_, i) => i + 1)
  .filter((m) => SIDE_CORNERS.every(([c, a, b]) => !(m & c) || !(m & (a | b))));

const count = (m: number): number => OFFSETS.filter(([bit]) => m & bit).length;

/** How the 3D view draws object `id` on the map as it stands: the shape its body's group names and the
 *  yaw it stands at. */
function drawn(w: SpecWorld, id: string): { shape: string | undefined; yaw: number } {
  const body = objectSlotInstances(w.state, w.object(id)!)[0]!;
  return { shape: body.groupKey.split('|')[1], yaw: body.inst.rotationY };
}

const shapesDrawn = (w: SpecWorld, ids: readonly string[]): Array<string | undefined> => ids.map((id) => drawn(w, id).shape);

describe('fences joining their neighbours', () => {
  spec('EDIT-94', 'a lone fence stands straight along the turn it was given', () => {
    const w = world();
    const at = w.openGround(6, 3);
    expect(pose(w, put(w, at.x, at.y))).toEqual({ shape: 'lone', turns: 0, mirror: false });
    expect(pose(w, put(w, at.x + 3, at.y, { rotation: 90 }))).toEqual({ shape: 'lone', turns: 1, mirror: false });
  });

  spec('EDIT-94', 'a run of three is one straight piece between two ends', () => {
    const w = world();
    const at = w.openGround(3, 1);
    const [a, b, c] = [0, 1, 2].map((i) => put(w, at.x + i, at.y));
    expect(shapeOf(w, a!)).toBe('end');
    expect(shapeOf(w, b!)).toBe('straight');
    expect(shapeOf(w, c!)).toBe('end');
    expect(fenceJoins(w.state, b!)).toBe(JOIN.E | JOIN.W);
  });

  spec('EDIT-94', 'the elbow of an L of three is a corner, its ends ignoring the diagonal', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const elbow = put(w, at.x, at.y);
    const east = put(w, at.x + 1, at.y);
    const south = put(w, at.x, at.y + 1, { rotation: 90 });
    expect(shapeOf(w, elbow)).toBe('corner');
    expect(shapeOf(w, east)).toBe('end');
    expect(shapeOf(w, south)).toBe('end');
  });

  spec('EDIT-94', 'each fence of a two-by-two block is a corner, the diagonal ignored', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const block = rect(at, 2, 2).map((c) => put(w, c.x, c.y));
    for (const o of block) expect(shapeOf(w, o)).toBe('corner');
  });

  spec('EDIT-94', 'a neighbour to its side keeps the fence on its turn with an arm reaching it', () => {
    const w = world();
    const at = w.openGround(1, 2);
    const fence = put(w, at.x, at.y);
    const below = put(w, at.x, at.y + 1);
    expect(pose(w, fence)).toEqual({ shape: 'side-arm', turns: 0, mirror: false });
    expect(shapeOf(w, below)).toBe('side-arm');
  });

  spec('EDIT-94', 'two fences meeting only at a corner both turn diagonal', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const a = put(w, at.x, at.y);
    const b = put(w, at.x + 1, at.y + 1);
    expect(shapeOf(w, a)).toBe('diagonal-end');
    expect(shapeOf(w, b)).toBe('diagonal-end');
    expect(fenceJoins(w.state, a)).toBe(JOIN.SE);
  });

  spec('EDIT-94', 'a fence of another item beside it leaves a fence lone, and an item that never joins has no pose', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const fence = put(w, at.x, at.y);
    put(w, at.x + 1, at.y, { item: OTHER_FENCE });
    const flower = put(w, at.x, at.y + 1, { item: FLOWER });
    expect(pose(w, fence)).toEqual({ shape: 'lone', turns: 0, mirror: false });
    expect(fencePoseOf(w.state, flower)).toBeNull();
  });

  spec('EDIT-94', 'a fence on half cells joins one a whole cell away, never one half a cell off', () => {
    const w = world();
    const at = w.openGround(6, 4);
    const a = put(w, at.x + 0.5, at.y);
    put(w, at.x + 1.5, at.y);
    expect(fenceJoins(w.state, a)).toBe(JOIN.E);

    const b = put(w, at.x + 0.5, at.y + 2);
    put(w, at.x + 2, at.y + 2);
    put(w, at.x + 1, at.y + 3);
    expect(fenceJoins(w.state, b)).toBe(0);
  });

  spec('EDIT-94', 'fences side by side on different layers do not join', () => {
    const w = world();
    const hill = w.openGround(8, 8);
    for (const [level, rows] of [[1, 8], [2, 4]] as const) {
      const out = w.stroke(rect(hill, 8, rows), TerrainType.Mountain, level);
      if (!out.ok) throw new Error(`level ${level} was refused: ${out.refusedBy.join(', ')}`);
    }
    // Level 2 holds terrain rows y to y + 3, which a fence anchored at y + 2.5 covers the last of.
    const x = hill.x + 3;
    const upper = put(w, x, hill.y + 2.5);
    const lower = put(w, x, hill.y + 3.5);
    const below = put(w, x, hill.y + 4.5);
    expect([upper, lower, below].map((o) => objectElevation(w.state, o))).toEqual([2, 1, 1]);
    expect(fenceJoins(w.state, upper)).toBe(0);
    expect(fenceJoins(w.state, lower)).toBe(JOIN.S);
  });

  spec('EDIT-94', 'a fence being placed or taken away changes its neighbours before the edit lands', () => {
    const w = world();
    const at: MacroCoord = w.openGround(3, 1);
    const a = put(w, at.x, at.y);
    const b = put(w, at.x + 1, at.y);
    const ghost: PlacedObject = { ...b, id: 'ghost', position: { x: at.x + 2, y: at.y } };
    const placing: JoinPreview = { added: [ghost], removedIds: new Set() };
    expect(fencePoseOf(w.state, b, placing)?.shape).toBe('straight');
    const leaving: JoinPreview = { added: [], removedIds: new Set([b.id]) };
    expect(fencePoseOf(w.state, a, leaving)?.shape).toBe('lone');
    expect(joinNeighbourIds(w.state, b)).toEqual([a.id]);
  });

  spec('EDIT-94', 'a fence carried beside a placed one joins it while it hovers, and an item that joins nothing previews nothing', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const placed = put(w, at.x, at.y);
    const ghost: PlacedObject = { id: 'ghost', catalogId: FENCE, position: { x: at.x + 1, y: at.y }, rotation: 0, elevation: placed.elevation };
    const carried = joinPreviewOf(w.state, [ghost])!;
    expect(carried.removedIds.size).toBe(0);
    expect(fencePoseOf(w.state, placed, carried)?.shape).toBe('end');
    expect(fencePoseOf(w.state, ghost, carried)?.shape).toBe('end');
    expect(shapeOf(w, placed)).toBe('lone');
    const flower: PlacedObject = { ...ghost, catalogId: FLOWER, position: { x: at.x, y: at.y + 1 } };
    expect(joinPreviewOf(w.state, [flower])).toBeNull();
  });

  spec('EDIT-94', 'fences dragged as a group stay joined at the target while the fence they left reads its own shape', () => {
    const w = world();
    const at = w.openGround(4, 3);
    const [left, ...run] = [0, 1, 2, 3].map((i) => put(w, at.x + i, at.y));
    const moved = run.map((o) => ({ ...o, position: { x: o.position.x, y: o.position.y + 2 } }));
    const dragging = joinPreviewOf(w.state, moved)!;
    expect([...dragging.removedIds].sort()).toEqual(run.map((o) => o.id).sort());
    expect(moved.map((o) => fencePoseOf(w.state, o, dragging)?.shape)).toEqual(['end', 'straight', 'end']);
    expect(fencePoseOf(w.state, left!, dragging)?.shape).toBe('lone');
    expect(shapeOf(w, left!)).toBe('end');
  });

  spec('EDIT-94', 'every join set a fence can have takes a shape whose joined arms are exactly that set', () => {
    expect(JOIN_SETS).toHaveLength(46);
    const reached = new Set<FenceShapeName>();
    for (const mask of [0, ...JOIN_SETS]) {
      const poses = ROTATIONS.map((r) => fencePose(mask, r));
      for (const p of poses) {
        const { arms, open } = CANONICAL_ARMS[p.shape];
        expect(placeArms(arms & ~open, p), `set ${mask} as ${p.shape}`).toBe(mask);
        reached.add(p.shape);
      }
      if (count(mask) > 1) {
        expect(new Set(poses.map((p) => JSON.stringify(p))).size, `set ${mask} whatever the turn`).toBe(1);
        expect(CANONICAL_ARMS[poses[0]!.shape].open).toBe(0);
      }
    }
    expect([...reached].sort()).toEqual([...FENCE_SHAPES].sort());
  });

  spec('EDIT-94', 'the 3D view redraws the fences beside one deleted, and again on undo and redo', () => {
    const w = world();
    const at = w.openGround(3, 1);
    const ids = [0, 1, 2].map((i) => put(w, at.x + i, at.y).id);
    expect(shapesDrawn(w, ids)).toEqual(['end', 'straight', 'end']);
    expect(w.remove(ids[1]!).ok).toBe(true);
    expect(shapesDrawn(w, [ids[0]!, ids[2]!])).toEqual(['lone', 'lone']);
    expect(w.undo()).toBe(true);
    expect(shapesDrawn(w, ids)).toEqual(['end', 'straight', 'end']);
    w.redo();
    expect(w.object(ids[1]!)).toBeUndefined();
    expect(shapesDrawn(w, [ids[0]!, ids[2]!])).toEqual(['lone', 'lone']);
  });

  spec('EDIT-94', 'locking the fences\' layer changes no shape the 3D view draws', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const ids = [put(w, at.x, at.y), put(w, at.x + 1, at.y), put(w, at.x, at.y + 1, { rotation: 90 })].map((o) => o.id);
    const before = ids.map((id) => drawn(w, id));
    expect(before.map((d) => d.shape)).toEqual(['corner', 'end', 'end']);
    w.lockLayer(objectElevation(w.state, w.object(ids[0]!)!), true);
    expect(ids.map((id) => drawn(w, id))).toEqual(before);
  });

  spec('EDIT-94', 'turning a lone fence turns it, and turning a fence in a run changes nothing drawn', () => {
    const w = world();
    const at = w.openGround(6, 1);
    const lone = put(w, at.x, at.y);
    expect(drawn(w, lone.id)).toEqual({ shape: 'lone', yaw: modelYaw(0) });
    expect(w.sandbox.rotateObject(lone, 90, { from: 0, to: 90 }).ok).toBe(true);
    expect(drawn(w, lone.id)).toEqual({ shape: 'lone', yaw: modelYaw(90) });

    const run = [3, 4, 5].map((i) => put(w, at.x + i, at.y));
    const middle = drawn(w, run[1]!.id);
    expect(middle.shape).toBe('straight');
    expect(w.sandbox.rotateObject(run[1]!, 90, { from: 0, to: 90 }).ok).toBe(true);
    expect(drawn(w, run[1]!.id)).toEqual(middle);
  });
});

/** A wall that joins the walls along its four sides alone. */
const WALL = 'outdoor-stone-garden-basic-wall';

/** The shape a wall joining along its sides alone takes from its side joins `mask` and its turn. */
function sideShape(mask: JoinMask, rotation: Rotation): FenceShapeName {
  const n = count(mask);
  if (n === 0) return 'lone';
  if (n === 1) return mask & (rotation % 180 === 0 ? JOIN.E | JOIN.W : JOIN.N | JOIN.S) ? 'end' : 'side-arm';
  if (n === 2) return mask === (JOIN.E | JOIN.W) || mask === (JOIN.N | JOIN.S) ? 'straight' : 'corner';
  return n === 3 ? 'tee' : 'cross';
}

describe('walls joining along their sides alone', () => {
  spec('EDIT-94', 'a wall meeting another only at a corner stays lone, both of them', () => {
    const w = world();
    const at = w.openGround(2, 2);
    const a = put(w, at.x, at.y, { item: WALL });
    const b = put(w, at.x + 1, at.y + 1, { item: WALL });
    expect(pose(w, a)).toEqual({ shape: 'lone', turns: 0, mirror: false });
    expect(pose(w, b)).toEqual({ shape: 'lone', turns: 0, mirror: false });
    expect(fenceJoins(w.state, a)).toBe(0);
    expect(joinNeighbourIds(w.state, a)).toEqual([]);
  });

  spec('EDIT-94', 'each of the seven shapes comes from its side neighbours under every turn, diagonal walls ignored', () => {
    const reached = new Set<FenceShapeName>();
    for (let mask = 0; mask < 16; mask++) {
      const w = world();
      const at = w.openGround(3, 3);
      const centre = { x: at.x + 1, y: at.y + 1 };
      for (const [bit, dx, dy] of OFFSETS.slice(0, 4)) if (mask & bit) put(w, centre.x + dx, centre.y + dy, { item: WALL });
      const poses = (): FencePose[] => ROTATIONS.map((rotation) => {
        const wall = put(w, centre.x, centre.y, { item: WALL, rotation });
        const p = pose(w, wall)!;
        expect(w.remove(wall.id).ok).toBe(true);
        expect(p.shape, `joins ${mask} turned ${rotation}`).toBe(sideShape(mask, rotation));
        const { arms, open } = CANONICAL_ARMS[p.shape];
        expect(placeArms(arms & ~open, p), `joins ${mask} turned ${rotation}`).toBe(mask);
        reached.add(p.shape);
        return p;
      });
      const alone = poses();
      for (const [, dx, dy] of OFFSETS.slice(4)) put(w, centre.x + dx, centre.y + dy, { item: WALL });
      expect(poses(), `joins ${mask} with every diagonal filled`).toEqual(alone);
      if (count(mask) > 1) expect(new Set(alone.map((p) => JSON.stringify(p))).size, `joins ${mask} whatever the turn`).toBe(1);
    }
    expect([...reached].sort()).toEqual(['corner', 'cross', 'end', 'lone', 'side-arm', 'straight', 'tee']);
  });

  spec('EDIT-94', 'joins a wall and the gate it stands in line with, at either end and at any turn, and never beside the gate', () => {
    const WALL = 'outdoor-stone-garden-basic-wall';
    const GATE = 'decoration-stone-garden-square-gate-wall';
    const w = world();
    const at = w.openGround(8, 8);
    const gate = put(w, at.x + 2, at.y + 1, { item: GATE });
    const west = put(w, at.x + 1, at.y + 1, { item: WALL });
    const east = put(w, at.x + 5, at.y + 1, { item: WALL });
    const beside = put(w, at.x + 3, at.y + 2, { item: WALL });
    const apart = put(w, at.x + 7, at.y + 1, { item: WALL });
    expect(fenceJoins(w.state, west)).toBe(JOIN.E);
    expect(fenceJoins(w.state, east)).toBe(JOIN.W);
    expect(fenceJoins(w.state, beside)).toBe(0);
    expect(fenceJoins(w.state, apart)).toBe(0);
    expect(shapeOf(w, west)).toBe('end');
    // The gate joins back at both ends and at no other side, and runs on to meet each wall.
    expect(fenceJoins(w.state, gate)).toBe(JOIN.E | JOIN.W);
    expect(shapeOf(w, gate)).toBe('straight');
    w.remove(east.id);
    expect(pose(w, gate)).toEqual({ shape: 'end', turns: 0, mirror: true });
    w.remove(west.id);
    expect(pose(w, gate)).toEqual({ shape: 'lone', turns: 0, mirror: false });

    const upright = put(w, at.x, at.y + 4, { item: GATE, rotation: 90 });
    const north = put(w, at.x, at.y + 3, { item: WALL });
    const south = put(w, at.x, at.y + 7, { item: WALL });
    expect(fenceJoins(w.state, north)).toBe(JOIN.S);
    expect(fenceJoins(w.state, south)).toBe(JOIN.N);
    expect(fenceJoins(w.state, upright)).toBe(JOIN.N | JOIN.S);
    // The walls at its ends are the ones a change to the gate redraws.
    expect(joinNeighbourIds(w.state, upright).sort()).toEqual([north.id, south.id].sort());
  });

  spec('EDIT-94', 'shows a wall joined to a gate that is carried to its end and not yet let go', () => {
    const WALL = 'outdoor-stone-garden-basic-wall';
    const GATE = 'decoration-stone-garden-square-gate-wall';
    const w = world();
    const at = w.openGround(8, 4);
    const wall = put(w, at.x, at.y + 1, { item: WALL });
    const carried: PlacedObject = { ...put(w, at.x + 2, at.y + 3, { item: GATE }), position: { x: at.x + 1, y: at.y + 1 } };
    expect(fenceJoins(w.state, wall)).toBe(0);
    const preview = joinPreviewOf(w.state, [carried])!;
    expect(fenceJoins(w.state, wall, preview)).toBe(JOIN.E);
    expect(fencePoseOf(w.state, carried, preview)?.shape).toBe('end');
  });
});
