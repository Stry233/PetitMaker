/** Items whose footprint has a half-cell side: placed, turned, judged, drawn and carried through
 *  every file and copy where they stood. The catalog holds none yet, so one item takes such a
 *  footprint for the length of these tests. */
import { afterAll, beforeAll, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { TerrainType, world, type SpecWorld } from '../_world';
import { Pointer, dragCopy, dragObject, objectsOf, pointAt } from './_editing';
import { ToolType } from '../../../state/editing/vocabulary';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog/catalog';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { buildObjectOccupancy, objectRect } from '../../../state/objects/object-geometry';
import { objectSpritePose } from '../../../view/map2d/draw/object-sprite';
import { objectInstance } from '../../../view/map3d/geometry/objects/object-meshes';
import { TILE_SIZE } from '../../../view/map2d/geometry/world';
import { cellKey } from '../../../core/grid/rect';
import { exportJson, importCode, installInto, preview, shareCode } from '../files/_files';
import { decodeArrangement, encodeArrangement } from '../../../io/clipboard/payload';
import { decodeBlueprints, encodeBlueprints } from '../../../io/blueprint';

/** The item that stands one and a half cells by one for these tests, and a whole-cell neighbour. */
const HALF = 'plant-agave';
const WHOLE = 'plant-azalea';
let original: CatalogEntry;

beforeAll(() => {
  original = getCatalogItem(HALF)!;
  __setCatalogItem({ ...original, width: 1.5, height: 1, rotatable: true, traits: [{ type: 'flat' }, { type: 'halfStep' }] });
});
afterAll(() => { __setCatalogItem(original); });

const placer = (w: SpecWorld, arming: { placementRotation?: 0 | 90 | 180 | 270 } = {}) =>
  new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: HALF, picks: [HALF], ...arming });

/** A click at map point (x, y), as the pointer lands it. */
function clickAt(p: Pointer, x: number, y: number): void {
  p.manager.handlePointerDown(x, y, 0);
  p.manager.handlePointerUp(x, y, 1000);
}

const only = (w: SpecWorld): PlacedObject => {
  const placed = objectsOf(w, HALF);
  expect(placed).toHaveLength(1);
  return placed[0]!;
};

const placeAt = (w: SpecWorld, item: string, c: MacroCoord, rotation: 0 | 90 = 0): string => {
  const out = w.place(item, c.x, c.y, { rotation });
  if (!out.ok) throw new Error(`${item} refused at ${c.x},${c.y}: ${out.refusedBy.join(', ')}`);
  return out.id!;
};

describe('items with a half-cell side', () => {
  spec('EDIT-84', 'the pointer lays one on the half point nearest where it holds the footprint, turned or not', () => {
    const w = world();
    const at = w.openGround(8, 8);
    // Held by its centre (EDIT-51): the pointer's nearest half point less half the footprint, on half cells.
    clickAt(placer(w), at.x + 2.1, at.y + 2.1);
    expect(only(w)).toMatchObject({ position: { x: at.x + 1.5, y: at.y + 1.5 }, rotation: 0 });
    expect(objectRect(only(w))).toMatchObject({ w: 1.5, h: 1 });
    w.undo();
    clickAt(placer(w, { placementRotation: 90 }), at.x + 2.1, at.y + 2.1);
    expect(only(w)).toMatchObject({ position: { x: at.x + 1.5, y: at.y + 1.5 }, rotation: 90 });
    expect(objectRect(only(w))).toMatchObject({ w: 1, h: 1.5 });
  });

  spec('EDIT-84', 'it stands flush against whole-cell neighbours on either side and refuses to overlap them', () => {
    const w = world();
    const at = w.openGround(8, 4);
    placeAt(w, WHOLE, { x: at.x + 1, y: at.y + 1 });
    placeAt(w, WHOLE, { x: at.x + 4, y: at.y + 1 });
    // Flush on its left: [at+2, at+3.5); flush on its right: [at+2.5, at+4).
    expect(w.place(HALF, at.x + 2, at.y + 1).ok).toBe(true);
    w.undo();
    expect(w.place(HALF, at.x + 2.5, at.y + 1).ok).toBe(true);
    w.undo();
    expect(w.place(HALF, at.x + 3, at.y + 1).refusedBy).toContain('V-PLACE-OVERLAP');
    expect(w.place(HALF, at.x + 0.5, at.y + 1).refusedBy).toContain('V-PLACE-OVERLAP');
    expect(w.place(HALF, at.x + 2.25, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
  });

  spec('EDIT-84', 'the rules judge the ground it rests on, and it occupies the cells it covers', () => {
    const w = world();
    const at = w.openGround(8, 6);
    // A water cell just past its right edge on whole cells, which an anchor half a cell to the left clears.
    expect(w.stroke([{ x: at.x + 4, y: at.y + 2 }], TerrainType.Water, 0).ok).toBe(true);
    const water = { x: at.x + 4, y: at.y + 2 };
    expect(w.state.cells[water.y]![water.x]!.terrain).toBeTruthy();
    expect(w.place(HALF, at.x + 2.5, at.y + 2).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.place(HALF, at.x + 2, at.y + 2).ok).toBe(true);
    const occupied = buildObjectOccupancy(w.state);
    // Terrain cells x+2 and x+3 hold its span [x+2, x+3.5); x+4 starts past it.
    expect([2, 3].every((dx) => occupied.has(cellKey(at.x + dx, at.y + 2)))).toBe(true);
    expect(occupied.has(cellKey(at.x + 4, at.y + 2))).toBe(false);
  });

  spec('EDIT-84', 'a turned one moved by the pointer keeps its half-cell anchor', () => {
    const w = world();
    const at = w.openGround(8, 8);
    const id = placeAt(w, HALF, { x: at.x + 1.5, y: at.y + 1 }, 90);
    const o = w.object(id)!;
    expect(dragObject(w, [id], id, pointAt(o.position.x + 0.5, o.position.y + 0.5), pointAt(o.position.x + 3.5, o.position.y + 2.5))).toBeNull();
    expect(w.object(id)).toMatchObject({ position: { x: at.x + 4.5, y: at.y + 3 }, rotation: 90 });
  });

  spec('EDIT-60', 'a Ctrl+drag copy of one lands as far from it as the pointer travelled', () => {
    const w = world();
    const at = w.openGround(10, 8);
    const id = placeAt(w, HALF, { x: at.x + 1, y: at.y + 1 });
    expect(dragCopy(w, [id], id, pointAt(at.x + 1.5, at.y + 1.5), pointAt(at.x + 4.5, at.y + 3.5))).toBeNull();
    expect(objectsOf(w, HALF).map((o) => o.position)).toEqual([{ x: at.x + 1, y: at.y + 1 }, { x: at.x + 4, y: at.y + 3 }]);
  });

  spec('EDIT-84', 'a placed one turns in place, its footprint turning with it', () => {
    const w = world();
    const at = w.openGround(8, 8);
    const id = placeAt(w, HALF, { x: at.x + 1.5, y: at.y + 1 });
    expect(w.sandbox.rotateObject(w.object(id)!, 90, { from: 0, to: 90 }).ok).toBe(true);
    expect(objectRect(w.object(id)!)).toEqual({ x: at.x + 1.5, y: at.y + 1, w: 1, h: 1.5 });
  });

  spec('EDIT-84', 'its 2D picture and 3D model take exactly its footprint', () => {
    const w = world();
    const at = w.openGround(6, 6);
    const o = w.object(placeAt(w, HALF, { x: at.x + 1.5, y: at.y + 1 }))!;
    const pose = objectSpritePose(o, getCatalogItem(HALF))!;
    expect({ x: pose.x, y: pose.y }).toEqual({ x: 0.75 * TILE_SIZE, y: 0.5 * TILE_SIZE });
    // Art 100 by 100 px, contained in its footprint at the catalog's fill.
    expect(pose.scale(100, 100).x).toBeCloseTo((TILE_SIZE / 100) * 1.1);
    const inst = objectInstance(w.state, o)!.inst;
    const { width, height } = w.state.template;
    expect({ x: inst.x, z: inst.z }).toEqual({ x: at.x + 1.5 + 0.75 - width / 2, z: at.y + 1 + 0.5 - height / 2 });
  });

  spec('EDIT-84', 'a map file, a share image, a blueprint and a copy bring it back where it stood', async () => {
    const w = world();
    const at = w.openGround(8, 6);
    placeAt(w, HALF, { x: at.x + 1.5, y: at.y + 1 });
    placeAt(w, HALF, { x: at.x + 4, y: at.y + 2.5 }, 90);
    const where = (objects: Iterable<PlacedObject>) => [...objects].filter((o) => o.catalogId === HALF)
      .map((o) => ({ ...o.position, rotation: o.rotation })).sort((a, b) => a.x - b.x);
    const stood = where(w.state.objects.values());

    const { deps, installed } = installInto();
    expect((await preview(exportJson(w.state))).commit(deps).status).toBe('imported');
    expect(where(installed.state!.objects.values())).toEqual(stood);

    const shared = await importCode(await shareCode(w.state));
    if (!shared.ok) throw new Error(shared.error.code);
    if (shared.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(where(shared.state.objects.values())).toEqual(stood);

    const ids = objectsOf(w, HALF).map((o) => o.id);
    const copied = w.sandbox.copy(ids);
    if (!copied.arrangement) throw new Error('nothing was copied');
    const pasted = decodeArrangement(encodeArrangement(copied.arrangement));
    if (pasted.kind !== 'ok' || !pasted.arrangement) throw new Error(pasted.kind);
    const a = pasted.arrangement;
    const back = world();
    const target = back.openGround(a.w + 2, a.h + 2);
    expect(back.sandbox.pasteWhole(a, target).refusal).toBeNull();
    const moved = (p: { x: number; y: number; rotation: number }) => ({ ...p, x: p.x - a.origin!.x + target.x, y: p.y - a.origin!.y + target.y });
    expect(where(back.state.objects.values())).toEqual(stood.map(moved));

    const frame = { x: at.x, y: at.y, w: 8, h: 6 };
    const record = await w.sandbox.saveBlueprint(frame, 'Halves');
    if (typeof record === 'string') throw new Error(record);
    const read = decodeBlueprints(encodeBlueprints([record]));
    if ('error' in read) throw new Error(read.error);
    expect(read.records[0]!.body.objects.filter((m) => m.catalogId === HALF).map((m) => ({ x: m.x, y: m.y, rotation: m.rotation })))
      .toEqual(stood.map((p) => ({ ...p, x: p.x - at.x, y: p.y - at.y })));
  });
});

describe('a decoration', () => {
  spec('EDIT-84', 'stands on half cells whatever its footprint, where a whole-cell item stays on whole cells', () => {
    const w = world();
    const at = w.openGround(8, 8);
    const booth = 'decoration-red-phone-booth';
    expect(getCatalogItem(booth)).toMatchObject({ width: 1, height: 1 });
    clickAt(new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: booth, picks: [booth] }), at.x + 2.1, at.y + 2.1);
    expect(objectsOf(w, booth).map((o) => o.position)).toEqual([{ x: at.x + 1.5, y: at.y + 1.5 }]);
    clickAt(new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: WHOLE, picks: [WHOLE] }), at.x + 5.1, at.y + 5.1);
    expect(objectsOf(w, WHOLE).map((o) => o.position)).toEqual([{ x: at.x + 5, y: at.y + 5 }]);
  });
});
