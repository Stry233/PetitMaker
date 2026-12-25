/** Moving, rotating and deleting objects, one at a time and as a selection, and the locked
 *  landmarks no edit may move. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world, type SpecWorld } from '../_world';
import { dragObject, objectsOf, picture, placeItem, plateau, pointAt } from './_editing';
import { clearAllObjects } from '../../../tools/generation';
import { candidateObject, flipGroup, groupBounds } from '../../../tools/objects';
import { placeObjectCommand } from '../../../core/model/command-build';
import { getCatalogItem } from '../../../state/catalog/catalog';
import type { Corners, MacroCoord, PlacedObject } from '../../../core/model/types';
import { CORNER_POS } from '../../../core/model/corners';
import { roadCellShape, roadCutOnMap } from '../../../core/domain/edge-cut/road-cut-states';
import { roadLookup } from '../../../state/objects/object-index';

const TREE = 'tree-apple';
const ROAD = 'path-overgrown-dirt';
/** A road tile's stored cut that reads as its lower left corner cut round on a tile joined on its north and east. */
const BL_ROUND: Corners = ['square', 'square', 'square', 'fan'];
const CABIN = 'building-bamboo-cabin';
const RAMP = 'ramp-park-steps';
/** A 1 by 1 table and a 1 by 1 item that stands on one; both may stand on half cells. */
const TABLE = 'furniture-afternoon-garden-table';
const GEMS = 'decoration-amberfall-blue-gemstones';
const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });
/** The centre of the cell an object's anchor stands in, where a press grabs it. */
const grip = (o: PlacedObject) => pointAt(o.position.x + 0.5, o.position.y + 0.5);
const place = (w: SpecWorld, item: string, c: MacroCoord): PlacedObject => {
  const o = placeItem(w, item, c);
  if (!o) throw new Error(`${item} refused at ${c.x},${c.y}`);
  return o;
};
const lay = (w: SpecWorld, item: string, c: MacroCoord): PlacedObject => {
  const placed = w.place(item, c.x, c.y);
  if (!placed.ok) throw new Error(`${item} refused at ${c.x},${c.y}: ${placed.refusedBy.join(', ')}`);
  return w.object(placed.id!)!;
};
const landmark = (w: SpecWorld) => [...w.state.objects.values()].find((o) => o.locked)!;
const where = (w: SpecWorld, ids: readonly string[]) => ids.map((id) => {
  const o = w.object(id)!;
  return { x: o.position.x, y: o.position.y, rotation: o.rotation };
});

describe('moving objects', () => {
  spec('EDIT-27', 'a dragged object moves as one undo step and takes the height of the ground it lands on', () => {
    const w = world();
    const at = w.openGround(10, 4);
    plateau(w, shift(at, 6, 0), 4, 4, 1);
    const tree = place(w, TREE, shift(at, 0, 1));
    const before = picture(w);
    expect(dragObject(w, [tree.id], tree.id, grip(tree), pointAt(at.x + 7.5, at.y + 1.5))).toBeNull();
    expect(w.object(tree.id)).toMatchObject({ position: { x: at.x + 7, y: at.y + 1 }, elevation: 1 });
    w.undo();
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-27', 'dragging one of a selection moves the whole selection as one undo step', () => {
    const w = world();
    const at = w.openGround(12, 6);
    const a = place(w, TREE, shift(at, 1, 1));
    const b = place(w, TREE, shift(at, 4, 2));
    const before = picture(w);
    expect(dragObject(w, [a.id, b.id], a.id, grip(a), pointAt(at.x + 6.5, at.y + 3.5))).toBeNull();
    expect(where(w, [a.id, b.id])).toEqual([{ x: at.x + 6, y: at.y + 3, rotation: 0 }, { x: at.x + 9, y: at.y + 4, rotation: 0 }]);
    w.undo();
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-27', 'a selection grabbed by the middle of an object moves as far as the pointer travels and comes back the same way', () => {
    const w = world();
    const at = w.openGround(12, 8);
    const a = lay(w, TABLE, shift(at, 1, 1));
    const b = lay(w, TABLE, shift(at, 3, 1));
    const ids = [a.id, b.id];
    expect(dragObject(w, ids, a.id, grip(a), pointAt(at.x + 4.5, at.y + 3.5))).toBeNull();
    expect(where(w, ids)).toEqual([{ x: at.x + 4, y: at.y + 3, rotation: 0 }, { x: at.x + 6, y: at.y + 3, rotation: 0 }]);
    expect(dragObject(w, ids, a.id, pointAt(at.x + 4.5, at.y + 3.5), grip(a))).toBeNull();
    expect(where(w, ids)).toEqual([{ ...a.position, rotation: 0 }, { ...b.position, rotation: 0 }]);
  });

  spec('EDIT-27', 'a table with something on it moves as the table alone does: by half cells, and back onto whole ones', () => {
    const w = world();
    const at = w.openGround(12, 6);
    const table = lay(w, TABLE, shift(at, 2, 2));
    const gems = lay(w, GEMS, shift(at, 2, 2));
    const ids = [table.id, gems.id];
    expect(dragObject(w, [table.id], table.id, grip(table), pointAt(at.x + 5.5, at.y + 2.5))).toBeNull();
    expect(where(w, ids).map(({ x, y }) => ({ x, y }))).toEqual([shift(at, 5, 2), shift(at, 5, 2)]);
    expect(dragObject(w, [table.id], table.id, pointAt(at.x + 5.5, at.y + 2.5), pointAt(at.x + 6, at.y + 2.5))).toBeNull();
    expect(where(w, ids).map(({ x, y }) => ({ x, y }))).toEqual([shift(at, 5.5, 2), shift(at, 5.5, 2)]);
    expect(dragObject(w, [table.id], table.id, pointAt(at.x + 6, at.y + 2.5), pointAt(at.x + 5.5, at.y + 2.5))).toBeNull();
    expect(where(w, ids).map(({ x, y }) => ({ x, y }))).toEqual([shift(at, 5, 2), shift(at, 5, 2)]);
  });

  spec('EDIT-27', 'a selection holding an object that stands on whole cells moves by whole cells wherever it is grabbed', () => {
    const w = world();
    const at = w.openGround(14, 8);
    const tree = place(w, TREE, shift(at, 1, 1));
    const table = lay(w, TABLE, shift(at, 1, 5));
    const ids = [tree.id, table.id];
    expect(dragObject(w, ids, table.id, grip(table), pointAt(at.x + 6.8, at.y + 5.5))).toBeNull();
    expect(where(w, ids).map(({ x, y }) => ({ x, y }))).toEqual([
      { x: tree.position.x + 5, y: tree.position.y }, shift(at, 6, 5),
    ]);
  });

  spec('EDIT-27', 'a selection moves once the pointer has travelled half a step, however near a cell edge it was pressed', () => {
    const w = world();
    const at = w.openGround(14, 8);
    const a = lay(w, TABLE, shift(at, 1, 1));
    const b = lay(w, TABLE, shift(at, 3, 1));
    const halves = [a.id, b.id];
    const xs = (ids: string[]) => where(w, ids).map(({ x }) => x - at.x);
    expect(dragObject(w, halves, a.id, pointAt(at.x + 1.2, at.y + 1.5), pointAt(at.x + 1.3, at.y + 1.5))).toBeNull();
    expect(xs(halves), 'a tenth of a cell is no step').toEqual([1, 3]);
    expect(dragObject(w, halves, a.id, pointAt(at.x + 1.2, at.y + 1.5), pointAt(at.x + 1.5, at.y + 1.5))).toBeNull();
    expect(xs(halves), 'three tenths is nearest half a cell').toEqual([1.5, 3.5]);
    const tree = place(w, TREE, shift(at, 1, 4));
    const table = lay(w, TABLE, shift(at, 5, 5));
    const wholes = [tree.id, table.id];
    expect(dragObject(w, wholes, table.id, pointAt(at.x + 5.9, at.y + 5.5), pointAt(at.x + 6.1, at.y + 5.5))).toBeNull();
    expect(xs([table.id]), 'crossing a cell edge by a fifth of a cell is no step').toEqual([5]);
    expect(dragObject(w, wholes, table.id, pointAt(at.x + 5.9, at.y + 5.5), pointAt(at.x + 6.5, at.y + 5.5))).toBeNull();
    expect(xs([table.id]), 'six tenths is nearest one cell').toEqual([6]);
  });

  spec('EDIT-27', 'ramps moved together onto a plateau of the same shape stay against its cliffs as they were turned', () => {
    const w = world();
    const at = w.openGround(26, 12);
    const from = shift(at, 3, 3), to = shift(at, 15, 3);
    plateau(w, from, 6, 6, 1);
    plateau(w, to, 6, 6, 1);
    const north = place(w, RAMP, shift(from, 3, 0));
    const west = place(w, RAMP, shift(from, 0, 3));
    expect([north.rotation, west.rotation]).toEqual([180, 270]);
    const press = { x: north.position.x + 0.5, y: north.position.y + 1 };
    expect(dragObject(w, [north.id, west.id], north.id, pointAt(press.x, press.y), pointAt(press.x + 12, press.y))).toBeNull();
    expect(where(w, [north.id, west.id])).toEqual([
      { x: north.position.x + 12, y: north.position.y, rotation: 180 },
      { x: west.position.x + 12, y: west.position.y, rotation: 270 },
    ]);
  });

  spec('EDIT-27', 'a group move one member cannot make leaves every member where it stood and names the rule', () => {
    const w = world();
    const plaza = landmark(w);
    const row = { x: plaza.position.x - 9, y: plaza.position.y + 10 };
    const a = place(w, TREE, row);
    const b = place(w, TREE, shift(row, 5, 0));
    const before = picture(w);
    const refusal = dragObject(w, [a.id, b.id], a.id, grip(a), pointAt(row.x + 5.5, row.y + 0.5));
    expect(refusal?.errors.map((e) => e.ruleId)).toContain('V-PLACE-OVERLAP');
    expect(picture(w)).toBe(before);
  });
});

describe('rotating objects', () => {
  /** A house and a tree beside it, the tree square and unable to turn. */
  function pair(w: SpecWorld) {
    const at = w.openGround(16, 16);
    const cabin = place(w, CABIN, shift(at, 3, 5));
    const tree = place(w, TREE, shift(at, 11, 7));
    return [cabin.id, tree.id];
  }
  const centre = (w: SpecWorld, ids: string[]) => {
    const b = groupBounds(ids.map((id) => w.object(id)!));
    return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  };

  spec('EDIT-28', 'a selection turns a quarter as one body about its centre, and four turns bring it home', () => {
    for (const turn of [1, -1] as const) {
      const w = world();
      const ids = pair(w);
      const home = where(w, ids);
      const pivot = centre(w, ids);
      expect(w.sandbox.rotateGroup(ids, turn).moved).toBe(2);
      const turned = centre(w, ids);
      expect(Math.abs(turned.x - pivot.x) + Math.abs(turned.y - pivot.y), 'about the centre').toBeLessThanOrEqual(1);
      expect(w.object(ids[0]!)!.rotation, 'the house turns').toBe(turn === 1 ? 90 : 270);
      expect(w.object(ids[1]!)!.rotation, 'the tree keeps its facing').toBe(0);
      expect(where(w, ids)[1], 'and is carried round').not.toEqual(home[1]);
      for (let i = 0; i < 3; i++) expect(w.sandbox.rotateGroup(ids, turn).moved).toBe(2);
      expect(where(w, ids)).toEqual(home);
    }
  });

  spec('EDIT-28', 'a road tile turned or flipped with its selection carries its corner cut with it', () => {
    const w = world();
    const at = w.openGround(8, 8);
    // An L of three: (0,0), (0,1) and (1,1), its corner tile cut round at its outer corner, the lower left.
    const cells = [shift(at, 2, 2), shift(at, 2, 3), shift(at, 3, 3)];
    const ids = cells.map((c, i) => {
      const road: PlacedObject = { ...candidateObject(getCatalogItem(ROAD)!, c, 0, w.state, { id: `road-${i}` }), ...(i === 1 ? { corners: BL_ROUND } : null) };
      expect(w.sandbox.execute(placeObjectCommand(road)).success).toBe(true);
      return road.id;
    });
    const cut = (): string => {
      const roads = roadLookup(w.state);
      const shape = roadCellShape(roads, w.object(ids[1]!)!);
      const held = roadCutOnMap(shape.state, shape.conn);
      return held ? `${CORNER_POS[held.corner]} ${held.kind}` : 'whole';
    };
    expect(cut()).toBe('BL round');
    const home = { corners: w.object(ids[1]!)!.corners, position: w.object(ids[1]!)!.position };
    // A quarter clockwise carries the lower left corner to the upper left.
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) { expect(w.sandbox.rotateGroup(ids, 1).moved).toBe(3); seen.push(cut()); }
    expect(seen).toEqual(['TL round', 'TR round', 'BR round', 'BL round']);
    expect({ corners: w.object(ids[1]!)!.corners, position: w.object(ids[1]!)!.position }, 'four turns bring the tile and its cut home').toEqual(home);
    expect(flipGroup(w.sandbox.executor, w.state, ids, { quarters: 0, mirror: true }).moved).toBe(3);
    expect(cut(), 'a mirror carries the cut to the lower right').toBe('BR round');
  });

  spec('EDIT-29', 'a turn is refused whole when a member is locked', () => {
    const w = world();
    const tree = place(w, TREE, w.openGround(3, 3));
    const before = picture(w);
    const res = w.sandbox.rotateGroup([landmark(w).id, tree.id], 1);
    expect(res.moved).toBe(0);
    expect(res.refusal).not.toBeNull();
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-29', 'a turn is refused whole when a member would land where the rules refuse it', () => {
    const w = world();
    const ids = pair(w);
    w.sandbox.rotateGroup(ids, 1);
    const landing = w.object(ids[1]!)!.position;
    w.undo();
    place(w, TREE, shift(landing, 0, 0));
    const before = picture(w);
    const res = w.sandbox.rotateGroup(ids, 1);
    expect(res.moved).toBe(0);
    expect(res.refusal).not.toBeNull();
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-29', 'a turn is refused whole when a member cannot turn and is not square, as a bridge', () => {
    const w = world();
    const at = w.openGround(12, 12);
    plateau(w, at, 4, 6, 1);
    plateau(w, shift(at, 8, 0), 4, 6, 1);
    const bridge = place(w, 'bridge-iron', shift(at, 5, 2));
    const tree = place(w, TREE, shift(at, 5, 9));
    const before = picture(w);
    const res = w.sandbox.rotateGroup([bridge.id, tree.id], 1);
    expect(res.moved).toBe(0);
    expect(res.refusal?.errors.map((e) => e.message)).toEqual(['error.span_no_group_rotate']);
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-29', 'a turn with a ramp in the selection is refused whole', () => {
    const w = world();
    const at = w.openGround(12, 12);
    plateau(w, at, 6, 6, 1);
    const ramp = place(w, 'ramp-grassy', shift(at, 5, 2));
    const tree = place(w, TREE, shift(at, 2, 2));
    const before = picture(w);
    const res = w.sandbox.rotateGroup([ramp.id, tree.id], 1);
    expect(res.moved).toBe(0);
    expect(res.refusal).not.toBeNull();
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-29', 'a single object whose turned footprint is refused stays as it was', () => {
    const w = world();
    const at = w.openGround(12, 12);
    const house = place(w, 'building-pine-cabin', shift(at, 2, 2));
    const flat = groupBounds([house]);
    expect(w.sandbox.rotateObject(w.object(house.id)!, 90, { from: 0, to: 90 }).ok, 'on open ground it turns').toBe(true);
    const turned = groupBounds([w.object(house.id)!]);
    w.undo();
    // Turned, the house reaches a column further: a tree just past that column keeps its spacing from
    // the house as it stands and is too close to it turned.
    expect(turned.maxX).toBeGreaterThan(flat.maxX);
    place(w, TREE, { x: turned.maxX, y: turned.minY });
    const before = picture(w);
    const res = w.sandbox.rotateObject(w.object(house.id)!, 90, { from: 0, to: 90 });
    expect(res.ok, 'with a tree where the turned house would reach').toBe(false);
    expect(picture(w)).toBe(before);
  });
});

describe('deleting objects', () => {
  spec('EDIT-30', 'deleting a selection removes its unlocked members in one step and keeps and counts the locked ones', () => {
    const w = world();
    const tree = place(w, TREE, w.openGround(3, 3));
    const plaza = landmark(w);
    const before = picture(w);
    const res = w.sandbox.deleteGroup([tree.id, plaza.id]);
    expect(res).toMatchObject({ deleted: 1, kept: 1, refusal: null });
    expect(w.object(tree.id)).toBeUndefined();
    expect(w.object(plaza.id)).toBeDefined();
    w.undo();
    expect(picture(w)).toBe(before);
  });

  spec('EDIT-30', 'a selection of locked objects only is refused and nothing changes', () => {
    const w = world();
    const locked = [...w.state.objects.values()].filter((o) => o.locked).map((o) => o.id);
    expect(locked.length).toBeGreaterThan(0);
    const before = picture(w);
    const res = w.sandbox.deleteGroup(locked);
    expect(res.deleted).toBe(0);
    expect(res.refusal?.errors.map((e) => e.ruleId)).toContain('V-LOCK-02');
    expect(picture(w)).toBe(before);
  });
});

describe('locked objects', () => {
  spec('EDIT-32', 'a planet\'s landmarks are never moved, turned or removed, and clearing every object leaves them', () => {
    const w = world();
    const plaza = landmark(w);
    const before = picture(w);
    expect(w.remove(plaza.id).refusedBy).toEqual(['V-LOCK-02']);
    expect(dragObject(w, [plaza.id], plaza.id, grip(plaza), pointAt(plaza.position.x - 3.5, plaza.position.y + 0.5))).not.toBeNull();
    expect(w.sandbox.rotateObject(plaza, 90, { from: 0, to: 90 }).ok).toBe(false);
    expect(w.sandbox.rotateGroup([plaza.id], 1).moved).toBe(0);
    expect(picture(w)).toBe(before);

    const landmarks = [...w.state.objects.values()].filter((o) => o.locked);
    place(w, TREE, w.openGround(3, 3));
    clearAllObjects({ state: w.state, execute: (cmd) => w.sandbox.execute(cmd) });
    expect(objectsOf(w, TREE)).toEqual([]);
    expect([...w.state.objects.values()]).toEqual(landmarks);
  });
});
