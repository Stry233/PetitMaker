/** Paint with a fence that joins its neighbours armed: one piece on every cell of the shape's trace,
 *  counted from the half point the stroke was pressed on, a rectangle or circle its outline alone,
 *  linked across corners for a fence that joins diagonally and along sides alone for the wall that
 *  joins only there; other half-cell items stay one at a time. Driven through the map's own tool
 *  manager on a spec world. */
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world, type SpecWorld } from '../_world';
import { Pointer, objectsOf } from './_editing';
import { ToolType, type BuildShape } from '../../../state/editing/vocabulary';
import type { MacroCoord, PlacedObject, Rotation } from '../../../core/model/types';
import { fencePoseOf } from '../../../state/objects/fence-joins';
import { brushBarRefusal, spacingApplies } from '../../../state/catalog/object-shelf-view';
import { armedPicksOf } from '../../../state/editing/edit-mode';
import { useEditorStore } from '../../../state/store';
import { toggleItemPick } from '../../../editor/editing/object-shelf';
import { resetStore } from '../../_support/store';
import { translateFor } from '../../../i18n/context';

/** A fence that joins its eight neighbours, and the wall that joins its four side neighbours alone. */
const FENCE = 'decoration-darkwood-fence';
const WALL = 'outdoor-stone-garden-basic-wall';
/** A one-cell item standing on half cells that joins nothing. */
const GEMS = 'decoration-amberfall-blue-gems';
const ROSE = 'flower-rose';

const painter = (w: SpecWorld, item: string, shape: BuildShape, opts: { spacing?: number; rotation?: Rotation } = {}) =>
  new Pointer(w, {
    tool: ToolType.ObjectPlacer, armedItem: item, picks: [item], objectBrush: 'paint', objectPaintShape: shape,
    objectPaintSpacing: opts.spacing ?? 0, placementRotation: opts.rotation ?? 0,
  });

/** Where `item`'s pieces stand, relative to `o`, sorted. */
const laid = (w: SpecWorld, item: string, o: MacroCoord): string[] =>
  objectsOf(w, item).map((f) => `${f.position.x - o.x},${f.position.y - o.y}`).sort();

const cells = (...xy: [number, number][]): string[] => xy.map(([x, y]) => `${x},${y}`).sort();

const shapeOf = (w: SpecWorld, f: PlacedObject) => fencePoseOf(w.state, f)?.shape;

/** The shapes a piece joined at exactly two places takes. */
const TWO_JOINS = new Set(['straight', 'corner', 'bend', 'diagonal-straight', 'diagonal-corner']);

/** Whether `keys` link into one piece through steps along sides alone, or also across corners. */
function linked(keys: readonly string[], corners: boolean): boolean {
  const all = new Set(keys);
  const seen = new Set([keys[0]!]);
  const queue = [keys[0]!];
  while (queue.length) {
    const [x, y] = queue.pop()!.split(',').map(Number) as [number, number];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx === 0 && dy === 0) || (!corners && dx !== 0 && dy !== 0)) continue;
        const k = `${x + dx},${y + dy}`;
        if (all.has(k) && !seen.has(k)) { seen.add(k); queue.push(k); }
      }
    }
  }
  return seen.size === all.size;
}

beforeEach(() => { resetStore(); });

describe('painting a joining fence', () => {
  spec('EDIT-69', 'a slanted line of a fence that joins diagonally lays single diagonal steps, one stroke one undo step', () => {
    const w = world();
    const o = w.openGround(6, 6);
    const before = w.fingerprint();
    painter(w, FENCE, 'line').drag(o, { x: o.x + 3, y: o.y + 3 });
    expect(laid(w, FENCE, o)).toEqual(cells([0, 0], [1, 1], [2, 2], [3, 3]));
    expect(objectsOf(w, FENCE).every((f) => Number.isInteger(f.position.x) && Number.isInteger(f.position.y)), 'on whole cells').toBe(true);
    w.undo();
    expect(w.fingerprint(), 'one undo takes the whole line back').toBe(before);
  });

  spec('EDIT-69', 'the same line of the wall that joins along sides alone steps as a staircase, every piece joined', () => {
    const w = world();
    const o = w.openGround(6, 6);
    painter(w, WALL, 'line').drag(o, { x: o.x + 3, y: o.y + 3 });
    const walls = laid(w, WALL, o);
    expect(walls).toHaveLength(7);
    expect(linked(walls, false), 'linked along sides').toBe(true);
    expect(objectsOf(w, WALL).every((f) => shapeOf(w, f) !== 'lone')).toBe(true);
  });

  spec('EDIT-69', 'a rectangle lays its outline alone, each piece joined to the two beside it', () => {
    const w = world();
    const o = w.openGround(8, 6);
    painter(w, FENCE, 'rect', { spacing: 2 }).drag(o, { x: o.x + 2, y: o.y + 1 }, { x: o.x + 4, y: o.y + 3 });
    const ring = [0, 1, 2, 3, 4].flatMap((x) => [0, 3].map((y): [number, number] => [x, y]))
      .concat([1, 2].flatMap((y) => [0, 4].map((x): [number, number] => [x, y])));
    expect(laid(w, FENCE, o), 'the spacing does not apply').toEqual(cells(...ring));
    expect(new Set(objectsOf(w, FENCE).map((f) => shapeOf(w, f)))).toEqual(new Set(['straight', 'corner']));
  });

  spec('EDIT-69', 'a circle lays its outline alone: across corners for the fence, a staircase along sides for the wall', () => {
    const w = world();
    const o = w.openGround(14, 6);
    const centre = { x: o.x + 2, y: o.y + 2 };
    painter(w, FENCE, 'circle').drag(centre, { x: centre.x + 2, y: centre.y + 2 });
    const fences = laid(w, FENCE, centre);
    expect(fences).toEqual(cells(
      [-1, -2], [0, -2], [1, -2], [-2, -1], [2, -1], [-2, 0], [2, 0], [-2, 1], [2, 1], [-1, 2], [0, 2], [1, 2],
    ));
    expect(objectsOf(w, FENCE).every((f) => TWO_JOINS.has(shapeOf(w, f)!)), 'a closed ring').toBe(true);
    const wallCentre = { x: o.x + 10, y: o.y + 2 };
    painter(w, WALL, 'circle').drag(wallCentre, { x: wallCentre.x + 2, y: wallCentre.y + 2 });
    const walls = laid(w, WALL, wallCentre);
    expect(walls).toEqual([...fences, ...cells([-1, -1], [1, -1], [-1, 1], [1, 1])].sort());
    expect(objectsOf(w, WALL).every((f) => TWO_JOINS.has(shapeOf(w, f)!)), 'a closed ring along sides').toBe(true);
  });

  spec('EDIT-69', 'a freehand drag and a curve lay one piece per cell, linked across corners', () => {
    const w = world();
    const o = w.openGround(10, 8);
    painter(w, FENCE, 'free').drag(o, { x: o.x + 1, y: o.y + 1 }, { x: o.x + 4, y: o.y + 1 });
    expect(laid(w, FENCE, o)).toEqual(cells([0, 0], [1, 1], [2, 1], [3, 1], [4, 1]));
    const curve = painter(w, FENCE, 'curve');
    curve.click({ x: o.x, y: o.y + 4 });
    curve.click({ x: o.x + 4, y: o.y + 6 });
    curve.doubleClick({ x: o.x + 8, y: o.y + 4 });
    const arc = laid(w, FENCE, o).filter((k) => Number(k.split(',')[1]) >= 4);
    expect(arc).toEqual(expect.arrayContaining(cells([0, 4], [4, 6], [8, 4])));
    expect(linked(arc, true)).toBe(true);
  });

  spec('EDIT-69', 'each piece is turned along the stroke where it has one neighbour, and a lone piece keeps its turn', () => {
    const w = world();
    const o = w.openGround(6, 6);
    painter(w, FENCE, 'line', { rotation: 0 }).drag(o, { x: o.x, y: o.y + 3 });
    const column = objectsOf(w, FENCE);
    expect(column).toHaveLength(4);
    const ends = column.filter((f) => f.position.y === o.y || f.position.y === o.y + 3);
    expect(ends.map((f) => shapeOf(w, f)), 'the ends run into the line').toEqual(['end', 'end']);
    painter(w, FENCE, 'free', { rotation: 90 }).click({ x: o.x + 4, y: o.y });
    const lone = objectsOf(w, FENCE).find((f) => f.position.x === o.x + 4)!;
    expect(lone.rotation).toBe(90);
  });

  spec('EDIT-67', 'a cell the rules refuse is skipped and counted, the rest of the outline laid', () => {
    const w = world();
    const o = w.openGround(6, 6);
    expect(w.place(ROSE, o.x + 2, o.y).ok).toBe(true);
    const p = painter(w, FENCE, 'rect');
    p.drag(o, { x: o.x + 4, y: o.y + 2 });
    expect(laid(w, FENCE, o)).toHaveLength(11);
    expect(laid(w, FENCE, o)).not.toContain('2,0');
    expect(p.toasts).toEqual([translateFor('en', 'objects.paint_skipped', { n: 1 })]);
  });

  spec('EDIT-69', 'a stroke pressed on the line between two rows lays its wall along that line, a cell apart and joined', () => {
    const w = world();
    const o = w.openGround(8, 6);
    const p = painter(w, WALL, 'line');
    p.manager.handlePointerDown(o.x + 1.5, o.y + 2, 0);
    p.manager.handlePointerMove(o.x + 4.5, o.y + 2.1, 0);
    expect(p.ghost.map((g) => `${g.x - o.x},${g.y - o.y}`).sort(), 'the preview stands where the release lays').toEqual(cells([1, 1.5], [2, 1.5], [3, 1.5], [4, 1.5]));
    p.manager.handlePointerUp(o.x + 4.5, o.y + 2.1, 1000);
    expect(laid(w, WALL, o)).toEqual(cells([1, 1.5], [2, 1.5], [3, 1.5], [4, 1.5]));
    expect(objectsOf(w, WALL).map((f) => shapeOf(w, f)).sort()).toEqual(['end', 'end', 'straight', 'straight']);
  });

  spec('EDIT-69', 'a freehand stroke keeps the half point it was pressed on through every later cell', () => {
    const w = world();
    const o = w.openGround(8, 6);
    const p = painter(w, FENCE, 'free');
    p.manager.handlePointerDown(o.x + 2, o.y + 2, 0);
    p.manager.handlePointerMove(o.x + 3.4, o.y + 2.3, 0);
    p.manager.handlePointerMove(o.x + 4.6, o.y + 2.4, 0);
    p.manager.handlePointerUp(o.x + 4.6, o.y + 2.4, 1000);
    expect(laid(w, FENCE, o)).toEqual(cells([1.5, 1.5], [2.5, 1.5], [3.5, 1.5], [4.5, 1.5]).sort());
  });

  spec('EDIT-69', 'the first piece of a stroke stands where Place lays one from the same press, and the hover shows it there', () => {
    for (const [x, y] of [[2.1, 1.6], [2.4, 1.2], [1.8, 1.9], [2.6, 2.3]] as const) {
      const placed = world(), painted = world();
      const a = placed.openGround(6, 6), b = painted.openGround(6, 6);
      const place = new Pointer(placed, { tool: ToolType.ObjectPlacer, armedItem: WALL, picks: [WALL], objectBrush: 'place' });
      place.manager.handlePointerDown(a.x + x, a.y + y, 0);
      place.manager.handlePointerUp(a.x + x, a.y + y, 1000);
      const paint = painter(painted, WALL, 'free');
      paint.manager.handlePointerMove(b.x + x, b.y + y, 0);
      const hover = paint.body && `${paint.body.at.x - b.x},${paint.body.at.y - b.y}`;
      paint.manager.handlePointerDown(b.x + x, b.y + y, 0);
      paint.manager.handlePointerUp(b.x + x, b.y + y, 1000);
      expect(laid(painted, WALL, b), `pressed at ${x},${y}`).toEqual(laid(placed, WALL, a));
      expect(hover, `hovered at ${x},${y}`).toBe(laid(placed, WALL, a)[0]);
    }
  });

  spec('EDIT-84', 'Place lays one fence on the half point nearest the pointer, as before', () => {
    const w = world();
    const o = w.openGround(6, 6);
    const p = new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: FENCE, picks: [FENCE], objectBrush: 'place' });
    p.manager.handlePointerDown(o.x + 2, o.y + 1.6, 0);
    p.manager.handlePointerUp(o.x + 2, o.y + 1.6, 1000);
    expect(objectsOf(w, FENCE).map((f) => f.position)).toEqual([{ x: o.x + 1.5, y: o.y + 1 }]);
  });
});

describe('what the brush offers', () => {
  const s = () => useEditorStore.getState();

  spec('EDIT-69', 'the brush is available with a joining fence armed, its spacing not, and a half-cell item that joins nothing stays one at a time', () => {
    s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: FENCE } });
    expect(brushBarRefusal(s())).toBeNull();
    expect(spacingApplies(s())).toBe(false);
    s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: GEMS } });
    expect(brushBarRefusal(s())).toBe('one-at-a-time');
    s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: ROSE } });
    expect(spacingApplies(s())).toBe(true);
  });

  spec('EDIT-69', 'with Paint chosen, a half-cell item that joins nothing places once as Place does', () => {
    const w = world();
    const o = w.openGround(8, 6);
    painter(w, GEMS, 'rect').drag(o, { x: o.x + 4, y: o.y + 3 });
    expect(objectsOf(w, GEMS)).toHaveLength(1);
  });

  spec('EDIT-70', 'a joining fence is armed alone', () => {
    s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: ROSE } });
    toggleItemPick(FENCE);
    expect(armedPicksOf(s())).toEqual([FENCE]);
    toggleItemPick(ROSE);
    expect(armedPicksOf(s())).toEqual([ROSE]);
  });
});
