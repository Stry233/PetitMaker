/** What a Paint stroke's rectangle or circle shows while it is dragged is what its release lays: the
 *  same pieces taken and the same spots skipped, judged in the order the release lays them, each with
 *  the stroke's earlier pieces already standing, so a region with room for only some of them shows
 *  only those. Driven through the map's own tool manager on a spec world. */
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, world, type SpecWorld } from '../_world';
import { Pointer, objectsOf } from './_editing';
import { findCell, groundAt, placed } from '../rules/_rules';
import { ToolType, type BuildShape } from '../../../state/editing/vocabulary';
import { CHUNK_LOAD_LIMIT, CHUNK_SIZE } from '../../../core/game/profile';
import { GRASS_ZONE } from '../../../core/game/zones';
import { mapChunkOrigin } from '../../../core/grid/map-chunks';
import { cellKey } from '../../../core/grid/rect';
import { buildObjectOccupancy } from '../../../state/objects/object-geometry';
import { getCatalogItem } from '../../../state/catalog/catalog';
import type { MacroCoord } from '../../../core/model/types';
import { resetStore } from '../../_support/store';
import { translateFor } from '../../../i18n/context';

const FENCE = 'outdoor-rustic-wooden-fence';
const ROSE = 'flower-rose';
const TREE = 'tree-apple';
const load = (item: string): number => getCatalogItem(item)!.loadValue;

/** The top-left cell of a region of open grass, with its trees planted two cells apart along its top
 *  rows until no other tree fits: what room is left takes a few pieces of a stroke, not all of them. */
function nearlyFullRegion(w: SpecWorld): MacroCoord {
  const origin = mapChunkOrigin(w.state.template);
  const occupied = buildObjectOccupancy(w.state);
  const open = (x: number, y: number) => groundAt(w, x, y) === GRASS_ZONE && !w.terrainAt({ x, y }) && !occupied.has(cellKey(x, y));
  const a = findCell(w, (x, y) => (x - origin.x) % CHUNK_SIZE === 0 && (y - origin.y) % CHUNK_SIZE === 0
    && rect({ x, y }, CHUNK_SIZE, CHUNK_SIZE).every((c) => open(c.x, c.y)));
  const trees = Math.floor(CHUNK_LOAD_LIMIT / load(TREE));
  for (let i = 0; i < trees; i++) placed(w, TREE, a.x + 2 * (i % 7), a.y + 2 * Math.floor(i / 7));
  return a;
}

/** How many of `item` the region's room still takes. */
const room = (item: string): number => Math.floor((CHUNK_LOAD_LIMIT - Math.floor(CHUNK_LOAD_LIMIT / load(TREE)) * load(TREE)) / load(item));

const painter = (w: SpecWorld, item: string, shape: BuildShape) => new Pointer(w, {
  tool: ToolType.ObjectPlacer, armedItem: item, picks: [item], objectBrush: 'paint', objectPaintShape: shape, objectPaintSpacing: 0, placementRotation: 0,
});

/** Drag from `a` to `b` and release: the pieces the preview showed standing just before the release,
 *  and the pieces of `item` the release laid, each as `x,y,turn`. */
function previewAndRelease(w: SpecWorld, item: string, shape: BuildShape, a: MacroCoord, b: MacroCoord) {
  const p = painter(w, item, shape);
  const key = (o: { x: number; y: number; rotation: number }) => `${o.x},${o.y},${o.rotation}`;
  p.press(a);
  p.move(b);
  const shown = p.ghost.map(key).sort();
  p.release(b);
  const laid = objectsOf(w, item).map((o) => key({ ...o.position, rotation: o.rotation })).sort();
  return { shown, laid, toasts: p.toasts };
}

beforeEach(() => { resetStore(); });

describe('a Paint preview in a nearly full region', () => {
  spec('EDIT-65', 'a rectangle of a joining fence shows only the pieces the region still has room for, the ones its release lays', () => {
    const w = world();
    const a = nearlyFullRegion(w);
    const { shown, laid, toasts } = previewAndRelease(w, FENCE, 'rect', { x: a.x + 2, y: a.y + 11 }, { x: a.x + 6, y: a.y + 14 });
    expect(laid).toHaveLength(room(FENCE));
    expect(shown).toEqual(laid);
    expect(toasts).toEqual([translateFor('en', 'objects.paint_skipped', { n: 14 - room(FENCE) })]);
  });

  spec('EDIT-65', 'a circle of a joining fence shows only the pieces its release lays', () => {
    const w = world();
    const a = nearlyFullRegion(w);
    const { shown, laid } = previewAndRelease(w, FENCE, 'circle', { x: a.x + 8, y: a.y + 12 }, { x: a.x + 10, y: a.y + 14 });
    expect(laid).toHaveLength(room(FENCE));
    expect(shown).toEqual(laid);
  });

  spec('EDIT-65', 'a rectangle of flowers shows only the flowers its release lays', () => {
    const w = world();
    const a = nearlyFullRegion(w);
    const { shown, laid } = previewAndRelease(w, ROSE, 'rect', { x: a.x + 2, y: a.y + 12 }, { x: a.x + 5, y: a.y + 14 });
    expect(laid).toHaveLength(room(ROSE));
    expect(shown).toEqual(laid);
  });
});

describe('a Paint figure over objects it leaves alone', () => {
  /** Open ground with roses standing inside where a figure dragged from `press` to `end` reaches. */
  function rosesInside(w: SpecWorld, at: readonly [number, number][]): MacroCoord {
    const o = w.openGround(9, 9);
    for (const [x, y] of at) placed(w, ROSE, o.x + x, o.y + y);
    return o;
  }

  /** The pointer comes to `a` and presses there, as a mouse does, and drags to `b`: whether the
   *  preview shows anything refused or an item beside the stroke's own pieces, and what it shows
   *  standing against what the release lays. */
  function dragOver(w: SpecWorld, shape: BuildShape, a: MacroCoord, b: MacroCoord) {
    const p = painter(w, FENCE, shape);
    const key = (o: { x: number; y: number; rotation: number }) => `${o.x},${o.y},${o.rotation}`;
    p.move(a);
    p.press(a);
    p.move(b);
    const seen = { refused: p.refusalShown, lone: p.body, shown: p.ghost.map(key).sort() };
    p.release(b);
    return { ...seen, laid: objectsOf(w, FENCE).map((f) => key({ ...f.position, rotation: f.rotation })).sort() };
  }

  spec('EDIT-65', 'a circle of a joining fence pressed on a rose at its centre shows its outline alone, the rose untinted', () => {
    const w = world();
    const o = rosesInside(w, [[4, 4], [3, 5]]);
    const { refused, lone, shown, laid } = dragOver(w, 'circle', { x: o.x + 4, y: o.y + 4 }, { x: o.x + 7, y: o.y + 7 });
    expect(refused).toBe(false);
    expect(lone).toBeNull();
    expect(shown).toEqual(laid);
    expect(objectsOf(w, ROSE)).toHaveLength(2);
  });

  spec('EDIT-65', 'a rectangle of a joining fence over roses shows its outline alone, the roses inside untinted', () => {
    const w = world();
    const o = rosesInside(w, [[2, 2], [4, 4], [5, 2]]);
    const { refused, lone, shown, laid } = dragOver(w, 'rect', o, { x: o.x + 7, y: o.y + 7 });
    expect(refused).toBe(false);
    expect(lone).toBeNull();
    expect(shown).toEqual(laid);
  });
});

describe('the preview right after a press lays something', () => {
  /** The pointer resting where it was released, as the map re-reads it once the press has laid. */
  const rest = (p: Pointer, at: MacroCoord) => { p.move(at); return p.refusalShown; };

  spec('UI-69', 'the pointer resting on the fence a Paint rectangle just laid shows no refusal, and the preview comes back as it moves on', () => {
    const w = world();
    const o = w.openGround(8, 8);
    const end = { x: o.x + 4, y: o.y + 3 };
    const p = painter(w, FENCE, 'rect');
    p.move(o);
    p.press(o);
    p.move(end);
    p.release(end);
    expect(objectsOf(w, FENCE).length).toBeGreaterThan(0);
    expect(rest(p, end), 'resting on the corner just laid').toBe(false);
    p.move({ x: end.x + 1, y: end.y });
    expect(p.cells, 'one cell on, over open ground').toEqual({ valid: true, skipped: 0 });
    p.move(end);
    expect(p.refusalShown, 'back on the fence, which a press there would refuse').toBe(true);
  });

  spec('UI-69', 'the pointer resting on the rose a Paint rectangle of roses just laid shows no refusal', () => {
    const w = world();
    const o = w.openGround(8, 8);
    const end = { x: o.x + 3, y: o.y + 3 };
    const p = painter(w, ROSE, 'rect');
    p.move(o);
    p.press(o);
    p.move(end);
    p.release(end);
    expect(objectsOf(w, ROSE).some((r) => r.position.x === end.x && r.position.y === end.y)).toBe(true);
    expect(rest(p, end)).toBe(false);
  });

  spec('UI-69', 'the pointer resting on the rose a click just placed shows no refusal, and moving off and back shows it', () => {
    const w = world();
    const o = w.openGround(4, 4);
    const p = new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: ROSE, picks: [ROSE], objectBrush: 'place' });
    p.move(o);
    p.click(o);
    expect(objectsOf(w, ROSE)).toHaveLength(1);
    expect(rest(p, o)).toBe(false);
    p.move({ x: o.x + 1, y: o.y });
    expect(p.cells?.valid, 'one cell on, over open ground').toBe(true);
    p.move(o);
    expect(p.refusalShown, 'back on the rose').toBe(true);
  });

  spec('UI-69', 'undoing the click while the pointer rests where it placed shows the preview there again', () => {
    const w = world();
    const o = w.openGround(4, 4);
    const p = new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: ROSE, picks: [ROSE], objectBrush: 'place' });
    p.move(o);
    p.click(o);
    p.move(o);
    expect(p.cells).toBeNull();
    w.undo();
    p.move(o);
    expect(p.cells).toEqual({ valid: true, skipped: 0 });
  });
});
