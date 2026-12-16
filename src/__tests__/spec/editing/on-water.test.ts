/** Items that float: one that stands only on water and one that stands on water or land, placed by the
 *  pointer, judged by the rules, drawn at the waterline and carried by files. The catalog holds none
 *  yet, so two items take the trait for the length of these tests. */
import { afterAll, beforeAll, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { TerrainType, rect, world, type SpecWorld } from '../_world';
import { placeItem, plateau } from './_editing';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog/catalog';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';
import type { MacroCoord, StandingSurface } from '../../../core/model/types';
import { objectElevation } from '../../../state/objects/object-geometry';
import { objectInstance } from '../../../view/map3d/geometry/objects/object-meshes';
import { surfaceY, waterSurfaceY } from '../../../view/map3d/geometry/coords';
import { exportJson, importCode, installInto, preview, shareCode } from '../files/_files';

/** Stands only on water; stands on water or land. */
const RAFT = 'plant-agave';
const BOAT = 'plant-azalea';
const TREE = 'tree-apple';
const originals = new Map<string, CatalogEntry>();
const floating = (id: string, on: StandingSurface[]) => {
  const item = getCatalogItem(id)!;
  originals.set(id, item);
  __setCatalogItem({ ...item, traits: [{ type: 'flat' }, { type: 'surfaces', on }] });
};

beforeAll(() => { floating(RAFT, ['water']); floating(BOAT, ['water', 'ground']); });
afterAll(() => { for (const item of originals.values()) __setCatalogItem(item); });

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });

/** A 4 by 4 pond at ground level with open land east of it; returns its top-left. */
function pond(w: SpecWorld): MacroCoord {
  const at = w.openGround(10, 6);
  const laid = w.stroke(rect(at, 4, 4), TerrainType.Water, 0);
  if (!laid.ok) throw new Error(`the pond was refused: ${laid.refusedBy.join(', ')}`);
  return at;
}

describe('items that float', () => {
  spec('EDIT-85', 'one that stands only on water is laid by the pointer where water lies under its whole footprint, at the water\'s layer', () => {
    const w = world();
    const at = pond(w);
    // A one-cell footprint rests on the two by two terrain cells from its anchor.
    const raft = placeItem(w, RAFT, shift(at, 1, 1));
    expect(raft).toMatchObject({ position: shift(at, 1, 1), elevation: 0 });
    expect(objectElevation(w.state, raft!)).toBe(0);
    expect(w.place(RAFT, at.x + 3, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.place(RAFT, at.x + 6, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
    expect(placeItem(w, RAFT, shift(at, 6, 1))).toBeNull();
  });

  spec('EDIT-85', 'one that stands on water or land stands wholly on either, never across the shore', () => {
    const w = world();
    const at = pond(w);
    expect(w.place(BOAT, at.x + 1, at.y + 1).ok).toBe(true);
    expect(w.place(BOAT, at.x + 6, at.y + 1).ok).toBe(true);
    // Its footprint at x + 3 rests on the pond's last column and the land east of it.
    expect(w.place(BOAT, at.x + 3, at.y + 2).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.place(BOAT, at.x + 4, at.y + 2).ok).toBe(true);
    expect(w.place(BOAT, at.x + 1, at.y + 3).refusedBy).toContain('V-PLACE-TRAIT');
  });

  spec('EDIT-85', 'on raised water it stands at the water\'s layer, and both views draw it on the water\'s surface', () => {
    const w = world();
    const at = w.openGround(10, 8);
    plateau(w, at, 6, 6, 1);
    const laid = w.stroke(rect(shift(at, 2, 2), 2, 2), TerrainType.Water, 1);
    expect(laid.ok, laid.refusedBy.join(', ')).toBe(true);
    const id = w.place(BOAT, at.x + 2, at.y + 2).id!;
    const boat = w.object(id)!;
    expect(boat.elevation).toBe(1);
    expect(objectInstance(w.state, boat)!.inst.y).toBeCloseTo(waterSurfaceY(1));
    const ashore = w.object(w.place(BOAT, at.x + 7, at.y + 1).id!)!;
    expect(objectInstance(w.state, ashore)!.inst.y).toBeCloseTo(surfaceY(0));
  });

  spec('EDIT-85', 'every other item stays off water as before', () => {
    const w = world();
    const at = pond(w);
    expect(w.place(TREE, at.x + 1, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.place('path-garden-stone', at.x + 1, at.y + 1).refusedBy).toContain('V-PLACE-TRAIT');
  });

  spec('EDIT-85', 'a map file and a share image bring a floating item back on the water where it stood', async () => {
    const w = world();
    const at = pond(w);
    w.place(RAFT, at.x + 1, at.y + 1);
    w.place(BOAT, at.x + 2, at.y + 2);
    const where = (objects: Iterable<{ catalogId: string; position: MacroCoord; elevation: number }>) => [...objects]
      .filter((o) => o.catalogId === RAFT || o.catalogId === BOAT).map((o) => ({ id: o.catalogId, ...o.position, elevation: o.elevation }))
      .sort((a, b) => a.x - b.x);
    const stood = where(w.state.objects.values());
    expect(stood).toHaveLength(2);
    const { deps, installed } = installInto();
    expect((await preview(exportJson(w.state))).commit(deps).status).toBe('imported');
    expect(where(installed.state!.objects.values())).toEqual(stood);
    const shared = await importCode(await shareCode(w.state));
    if (!shared.ok) throw new Error(shared.error.code);
    if (shared.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(where(shared.state.objects.values())).toEqual(stood);
  });
});
