/** What objects need from the ground and from one another. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world } from '../_world';
import type { Rotation } from '../../../core/model/types';
import { build, inStroke, move, peel, placed, turn } from './_rules';

const M = TerrainType.Mountain;
const W = TerrainType.Water;

describe('objects and terrain', () => {
  spec('V-PLACE-BLOCK', 'refuses terrain on a cell a tree reaches across the half-cell offset and takes it one cell further', () => {
    const w = world();
    const at = w.openGround(4, 3);
    placed(w, 'tree-apple', at.x, at.y);
    const before = w.fingerprint();
    expect(w.stroke([at], M, 1).refusedBy).toContain('V-PLACE-BLOCK');
    expect(w.stroke([{ x: at.x + 1, y: at.y + 1 }], M, 1).refusedBy).toContain('V-PLACE-BLOCK');
    expect(w.fingerprint()).toBe(before);
    expect(w.stroke([{ x: at.x + 2, y: at.y }], M, 1).ok).toBe(true);
  });

  spec('V-PLACE-BLOCK', 'refuses erasing terrain under a tree and takes the cell beside it', () => {
    const w = world();
    const at = w.openGround(4, 3);
    build(w, [rect(at, 4, 3), M, 1]);
    placed(w, 'tree-apple', at.x, at.y, { elevation: 1 });
    const before = w.fingerprint();
    expect(peel(w, [{ x: at.x + 1, y: at.y + 1 }]).refusedBy).toContain('V-PLACE-BLOCK');
    expect(w.fingerprint()).toBe(before);
    expect(peel(w, [{ x: at.x + 3, y: at.y }]).ok).toBe(true);
  });

  spec('V-PLACE-BLOCK', 'carries a road up with the mountain painted under it and refuses water there', () => {
    const w = world();
    const at = w.openGround(3, 3);
    const road = placed(w, 'path-blue-board', at.x, at.y);
    const before = w.fingerprint();
    expect(w.stroke([at], W, 1).refusedBy).toContain('V-PLACE-BLOCK');
    expect(w.fingerprint()).toBe(before);
    expect(w.stroke(rect(at, 2, 2), M, 1).ok).toBe(true);
    expect(w.object(road.id)?.elevation).toBe(1);
  });
});

describe('what each item needs', () => {
  spec('V-PLACE-TRAIT', 'refuses a tree whose ground reaches a raised cell across the half-cell offset and takes it one column over', () => {
    const w = world();
    const at = w.openGround(4, 3);
    const block = { x: at.x + 2, y: at.y + 1 };
    build(w, [[block], M, 1]);
    const before = w.fingerprint();
    expect(w.place('tree-apple', block.x - 1, block.y - 1).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('tree-apple', block.x - 2, block.y - 1).ok).toBe(true);
  });

  spec('V-PLACE-TRAIT', 'refuses a road on water and takes it on dry ground', () => {
    const w = world();
    const at = w.openGround(6, 3);
    const pool = { x: at.x + 1, y: at.y + 1 };
    build(w, [rect(at, 3, 3).filter((c) => c.x !== pool.x || c.y !== pool.y), M, 1], [[pool], W, 1]);
    const before = w.fingerprint();
    expect(w.place('path-blue-board', pool.x, pool.y, { elevation: 1 }).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('path-blue-board', at.x + 4, at.y).ok).toBe(true);
  });

  spec('V-PLACE-TRAIT', 'keeps trees a cell apart at their sides and corners', () => {
    const w = world();
    const at = w.openGround(4, 4);
    placed(w, 'tree-apple', at.x, at.y);
    const before = w.fingerprint();
    expect(w.place('tree-apple', at.x + 1, at.y).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.place('tree-apple', at.x + 1, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('tree-apple', at.x + 2, at.y + 2).ok).toBe(true);
  });

  spec('V-PLACE-TRAIT', 'keeps a sapling a cell from a house as it keeps a tree, whichever is placed first, and takes it beside a sapling or a tree', () => {
    const w = world();
    const at = w.openGround(16, 12);
    const cabin = placed(w, 'building-bamboo-cabin', at.x + 2, at.y + 2);
    const side = cabin.position.x - 1;
    const before = w.fingerprint();
    expect(w.place('tree-apple-sapling', side, cabin.position.y).refusedBy).toEqual(['V-PLACE-TRAIT']);
    expect(w.place('tree-apple-sapling', side, cabin.position.y - 1).refusedBy).toEqual(['V-PLACE-TRAIT']);
    expect(w.place('tree-apple', side, cabin.position.y).refusedBy).toEqual(['V-PLACE-TRAIT']);
    expect(w.fingerprint()).toBe(before);
    const sapling = placed(w, 'tree-apple-sapling', side - 1, cabin.position.y);
    expect(w.place('tree-fir-sapling', sapling.position.x - 1, sapling.position.y).ok).toBe(true);
    expect(w.place('tree-apple', sapling.position.x, sapling.position.y + 1).ok).toBe(true);
    const lone = placed(w, 'tree-ginkgo-sapling', at.x + 12, at.y + 2);
    const held = w.fingerprint();
    expect(w.place('building-forest-cabin', lone.position.x + 1, lone.position.y).refusedBy).toEqual(['V-PLACE-TRAIT']);
    expect(w.fingerprint()).toBe(held);
  });

  spec('V-PLACE-TRAIT', 'takes two houses side by side, back to back, door to door and corner to corner', () => {
    // The first house's door side is its bottom edge; a half turn faces the second's the other way.
    const beside: readonly [how: string, dx: number, dy: number, rotation: Rotation][] = [
      ['side by side', 5, 0, 0], ['back to back', 0, -5, 180], ['door to door', 0, 5, 180], ['corner to corner', 5, 5, 0],
    ];
    for (const [how, dx, dy, rotation] of beside) {
      const w = world();
      const at = w.openGround(9, 15);
      placed(w, 'building-myhouse', at.x, at.y + 5);
      expect(w.place('building-boat-cabin', at.x + dx, at.y + 5 + dy, { rotation }).refusedBy, how).toEqual([]);
    }
  });

  spec('V-PLACE-TRAIT', 'takes a house against Glenn\'s Goods and against the Omni-Gallery, and the two against each other', () => {
    const w = world();
    const at = w.openGround(16, 7);
    // The shop is 7 wide and the gallery 4.
    placed(w, 'facility-shop', at.x + 4, at.y);
    expect(w.place('facility-pavilion', at.x, at.y).refusedBy).toEqual([]);
    expect(w.place('building-myhouse', at.x + 11, at.y).refusedBy).toEqual([]);

    const gallery = world();
    placed(gallery, 'facility-pavilion', at.x, at.y);
    expect(gallery.place('building-myhouse', at.x + 4, at.y).refusedBy).toEqual([]);
  });

  spec('V-PLACE-TRAIT', 'refuses a tree on a half cell and takes a ramp there', () => {
    const w = world();
    const at = w.openGround(6, 9);
    build(w, [rect(at, 6, 6), M, 1]);
    const before = w.fingerprint();
    expect(w.place('tree-apple', at.x + 2.5, at.y + 7).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.fingerprint()).toBe(before);
    const ramp = w.place('ramp-grassy', at.x + 2.5, at.y + 6);
    expect(ramp.ok).toBe(true);
    expect(Number.isInteger(w.object(ramp.id!)!.position.x)).toBe(false);
  });

  /** Two plateaus one level up with `gap` cells of ground between them, and a bridge dropped into the gap. */
  function bridgeOver(gap: number) {
    const w = world();
    const at = w.openGround(12, 4);
    build(w, [[...rect(at, 3, 4), ...rect({ x: at.x + 3 + gap, y: at.y }, 3, 4)], M, 1]);
    const before = w.fingerprint();
    const outcome = w.place('bridge-iron', at.x + 3, at.y + 1);
    return { w, at, before, outcome };
  }

  spec('V-PLACE-TRAIT', 'snaps a bridge across a gap of three to six cells and refuses two or seven', () => {
    for (const gap of [2, 7]) {
      const { w, before, outcome } = bridgeOver(gap);
      expect(outcome.refusedBy).toContain('V-PLACE-TRAIT');
      expect(w.fingerprint()).toBe(before);
    }
    for (const gap of [3, 6]) {
      const { w, at, outcome } = bridgeOver(gap);
      expect(outcome.ok).toBe(true);
      expect(w.object(outcome.id!)).toMatchObject({ position: { x: at.x + 2 }, elevation: 1, spanLength: gap + 1 });
    }
  });

  spec('V-PLACE-TRAIT', 'refuses a bridge between ends of different heights', () => {
    const w = world();
    const at = w.openGround(12, 4);
    const far = rect({ x: at.x + 6, y: at.y }, 3, 4);
    build(w, [[...rect(at, 3, 4), ...far], M, 1], [far, M, 2]);
    const before = w.fingerprint();
    expect(w.place('bridge-iron', at.x + 3, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.fingerprint()).toBe(before);
  });

  spec('V-PLACE-TRAIT', 'snaps a one-level ramp onto a one-level cliff and refuses it at a two-level cliff', () => {
    const low = world();
    const at = low.openGround(6, 9);
    build(low, [rect(at, 6, 6), M, 1]);
    expect(low.place('ramp-grassy', at.x + 2, at.y + 6).ok).toBe(true);

    const high = world();
    build(high, [rect(at, 6, 6), M, 1], [rect(at, 6, 6), M, 2]);
    const before = high.fingerprint();
    expect(high.place('ramp-grassy', at.x + 2, at.y + 6).refusedBy).toContain('V-PLACE-TRAIT');
    expect(high.fingerprint()).toBe(before);
  });
});

describe('the ground at a house door', () => {
  const HOUSE = 'building-myhouse';

  // The 5-by-5 house's door side is its bottom edge, at y + 5; terrain cell row r covers [r - 0.5, r + 0.5),
  // so row y + 6 is the first that lies wholly past the footprint.
  spec('V-PLACE-TRAIT', 'takes a house whose door side meets a drop, higher ground or water half a cell past its footprint', () => {
    const ledge = world();
    const at = ledge.openGround(6, 9);
    build(ledge, [rect(at, 6, 6), M, 1]);
    expect(ledge.place(HOUSE, at.x, at.y, { elevation: 1 }).refusedBy).toEqual([]);

    const cliff = world();
    build(cliff, [rect({ x: at.x, y: at.y + 6 }, 6, 2), M, 1]);
    expect(cliff.place(HOUSE, at.x, at.y).refusedBy).toEqual([]);

    const pond = world();
    build(pond, [rect({ x: at.x, y: at.y + 6 }, 6, 2), W, 0]);
    expect(pond.place(HOUSE, at.x, at.y).refusedBy).toEqual([]);
  });

  spec('V-PLACE-TRAIT', 'refuses a house whose own row at the door is not level with the rest of its footprint', () => {
    const w = world();
    const at = w.openGround(6, 9);
    build(w, [rect(at, 6, 5), M, 1]);
    const before = w.fingerprint();
    expect(w.place(HOUSE, at.x, at.y, { elevation: 1 }).refusedBy).toEqual(['V-PLACE-TRAIT']);
    expect(w.fingerprint()).toBe(before);
  });

  spec('V-PLACE-TRAIT', 'takes lowering, raising and flooding the ground right in front of a standing door', () => {
    const w = world();
    const at = w.openGround(6, 9);
    build(w, [rect(at, 6, 8), M, 1]);
    placed(w, HOUSE, at.x, at.y, { elevation: 1 });
    const row = (y: number) => rect({ x: at.x, y }, 6, 1);
    expect(peel(w, row(at.y + 7)).refusedBy).toEqual([]);
    expect(peel(w, row(at.y + 6)).refusedBy).toEqual([]);
    expect(w.stroke(row(at.y + 6), M, 1).refusedBy).toEqual([]);
    expect(w.stroke(row(at.y + 6), M, 2).refusedBy).toEqual([]);
    const before = w.fingerprint();
    expect(peel(w, row(at.y + 5)).refusedBy).toContain('V-PLACE-BLOCK');
    expect(w.fingerprint()).toBe(before);
  });

  spec('V-PLACE-TRAIT', 'takes turning a house to face higher ground', () => {
    const w = world();
    const at = w.openGround(5, 5, 4);
    // A quarter turn faces the door to -x (`state/objects/object-geometry.ts:doorOf`).
    build(w, [[{ x: at.x - 2, y: at.y + 2 }], M, 1]);
    const house = placed(w, HOUSE, at.x, at.y);
    expect(turn(w, house, 90).refusedBy).toEqual([]);
  });
});

describe('objects and one another', () => {
  spec('V-PLACE-OVERLAP', 'refuses two objects on one cell and takes them edge to edge', () => {
    const w = world();
    const at = w.openGround(3, 3);
    placed(w, 'flower-protea', at.x, at.y);
    const before = w.fingerprint();
    expect(w.place('flower-protea', at.x, at.y).refusedBy).toContain('V-PLACE-OVERLAP');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('flower-protea', at.x + 1, at.y).ok).toBe(true);
  });

  spec('V-PLACE-OVERLAP', 'judges a turned footprint', () => {
    const w = world();
    const at = w.openGround(8, 8);
    // The 4-by-6 pavilion turned a quarter stands 6 wide and 4 tall.
    placed(w, 'facility-pavilion', at.x, at.y, { rotation: 90 });
    const before = w.fingerprint();
    expect(w.place('flower-protea', at.x + 5, at.y + 2).refusedBy).toContain('V-PLACE-OVERLAP');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('flower-protea', at.x + 2, at.y + 4).ok).toBe(true);
  });

  spec('V-PLACE-OVERLAP', 'lays a road under a building made to stand on pavement, and only a plantable road under a tree', () => {
    const w = world();
    const at = w.openGround(10, 6);
    placed(w, 'tree-apple', at.x, at.y);
    placed(w, 'other-medium-trading-rack', at.x + 4, at.y);
    const before = w.fingerprint();
    expect(w.place('path-blue-board', at.x, at.y).refusedBy).toContain('V-PLACE-OVERLAP');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('path-blue-board', at.x + 4, at.y).ok).toBe(true);
    expect(w.place('path-tilled-soil', at.x, at.y).ok).toBe(true);
  });

  spec('V-PLACE-OVERLAP', 'lays a road under the low end of a ramp and keeps it off the cell over the cliff', () => {
    const w = world();
    const at = w.openGround(6, 9);
    build(w, [rect(at, 6, 6), M, 1]);
    const ramp = placed(w, 'ramp-grassy', at.x + 2, at.y + 6);
    const { x, y } = ramp.position;
    expect(w.place('path-blue-board', x, y + 1).ok).toBe(true);
    expect(w.place('path-blue-board', x + 1, y + 1).ok).toBe(true);
    const before = w.fingerprint();
    expect(w.place('path-blue-board', x, y).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.fingerprint()).toBe(before);
  });

  spec('V-PLACE-OVERLAP', 'takes a tree moved onto a road and removes the road, and keeps the road under a stall', () => {
    const w = world();
    const at = w.openGround(10, 6);
    const under = placed(w, 'path-blue-board', at.x, at.y);
    const kept = placed(w, 'path-blue-board', at.x + 6, at.y);
    const tree = placed(w, 'tree-apple', at.x, at.y + 3);
    const stall = placed(w, 'other-medium-trading-rack', at.x + 6, at.y + 3);
    expect(move(w, tree, at.x, at.y).ok).toBe(true);
    expect(w.object(under.id)).toBeUndefined();
    expect(move(w, stall, at.x + 6, at.y).ok).toBe(true);
    expect(w.object(kept.id)).toBeDefined();
  });

  spec('V-PLACE-OVERLAP', 'refuses a second road on one paving layer and takes a print over it', () => {
    const w = world();
    const at = w.openGround(3, 3);
    placed(w, 'path-blue-board', at.x, at.y);
    const before = w.fingerprint();
    expect(w.place('path-tilled-soil', at.x, at.y).refusedBy).toContain('V-PLACE-OVERLAP');
    expect(w.fingerprint()).toBe(before);
    expect(w.place('print-field-line', at.x, at.y).ok).toBe(true);
  });

  spec('V-PLACE-MAX', 'refuses a second one-of-a-kind house, and lets the one placed move and turn', () => {
    const w = world();
    const a = w.openGround(5, 5, 4);
    const house = placed(w, 'building-bamboo-cabin', a.x, a.y);
    const b = w.openGround(5, 5, 4);
    const before = w.fingerprint();
    expect(w.place('building-bamboo-cabin', b.x, b.y).refusedBy).toContain('V-PLACE-MAX');
    expect(w.fingerprint()).toBe(before);
    expect(turn(w, house, 270).ok).toBe(true);
    expect(move(w, w.object(house.id)!, a.x + 1, a.y).ok).toBe(true);
    expect(w.remove(house.id).ok).toBe(true);
    expect(w.place('building-bamboo-cabin', b.x, b.y).ok).toBe(true);
  });

  spec('V-PLACE-COATED', 'refuses a stroke that leaves a tree or a flower on a road and takes either on a plantable road', () => {
    const w = world();
    const at = w.openGround(9, 3);
    placed(w, 'path-blue-board', at.x, at.y);
    placed(w, 'path-tilled-soil', at.x + 3, at.y);
    placed(w, 'path-tilled-soil', at.x + 6, at.y);
    const before = w.fingerprint();
    expect(inStroke(w, () => w.place('tree-apple', at.x, at.y)).refusedBy).toContain('V-PLACE-COATED');
    expect(inStroke(w, () => w.place('flower-protea', at.x, at.y)).refusedBy).toContain('V-PLACE-COATED');
    expect(w.fingerprint()).toBe(before);
    expect(inStroke(w, () => w.place('flower-protea', at.x + 3, at.y)).ok).toBe(true);
    expect(inStroke(w, () => w.place('tree-apple', at.x + 6, at.y)).ok).toBe(true);
  });

  spec('V-PLACE-COATED', 'lets a building made to stand on pavement keep the road under it', () => {
    const w = world();
    const at = w.openGround(3, 3);
    placed(w, 'path-blue-board', at.x, at.y);
    expect(inStroke(w, () => w.place('other-medium-trading-rack', at.x, at.y)).ok).toBe(true);
  });
});
