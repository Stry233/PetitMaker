/** Crops and farmland: a crop lays its farmland and takes it away again, farmland laid first stays,
 *  only crops stand on farmland, and a map holds no more farm plots than its planet level allows. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world, type SpecWorld } from '../_world';
import { placeObjectCommand, removeObjectCommand } from '../../../core/model/command-build';
import { candidateObject } from '../../../tools/objects';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { farmlandAt, farmPlotsUsed } from '../../../state/objects/farmland';
import { isSandZone } from '../../../core/game/zones';
import type { MacroCoord } from '../../../core/model/types';

const CROP = 'crop-tomato';
const FARMLAND = 'path-farmland';
const FLOWER = 'flower-rose';

/** `body` as one gesture: a stroke opened, its commands run, and the stroke committed with its repairs
 *  and end-of-stroke rules, as a release does. Returns the rules the commit refused by. */
function gesture(w: SpecWorld, body: () => void): string[] {
  w.sandbox.beginStroke();
  body();
  return w.sandbox.commit().map((e) => e.ruleId);
}

/** Move the object `id` to `to`, as a drag does: lifted, then the same object placed at its new anchor. */
function moveTo(w: SpecWorld, id: string, to: MacroCoord): void {
  const obj = w.object(id)!;
  w.sandbox.execute(removeObjectCommand(obj));
  const moved = candidateObject(getCatalogItem(obj.catalogId)!, to, obj.rotation, w.state, { id });
  expect(w.sandbox.execute(placeObjectCommand(moved)).errors).toEqual([]);
}

describe('crops and their farmland', () => {
  spec('EDIT-102', 'a crop placed on grass lays farmland under it, undone with it in one step', () => {
    const w = world();
    const at = w.openGround(3, 3);
    const before = w.fingerprint();
    let id = '';
    expect(gesture(w, () => { id = w.place(CROP, at.x, at.y).id!; })).toEqual([]);
    expect(farmlandAt(w.state, at)?.catalogId).toBe('path-farmland-crop');
    expect(farmPlotsUsed(w.state)).toBe(1);
    expect(w.object(id)).toBeDefined();
    w.undo();
    expect(w.fingerprint()).toBe(before);
  });

  spec('EDIT-102', 'deleting a crop takes away the farmland it laid and keeps farmland laid before it', () => {
    const w = world();
    const at = w.openGround(4, 3);
    let own = '';
    let onLaid = '';
    gesture(w, () => {
      own = w.place(CROP, at.x, at.y).id!;
      expect(w.place(FARMLAND, at.x + 2, at.y).ok).toBe(true);
      onLaid = w.place(CROP, at.x + 2, at.y).id!;
    });
    gesture(w, () => { w.sandbox.execute(removeObjectCommand({ id: own })); w.sandbox.execute(removeObjectCommand({ id: onLaid })); });
    expect(farmlandAt(w.state, at)).toBeUndefined();
    expect(farmlandAt(w.state, { x: at.x + 2, y: at.y })?.catalogId).toBe(FARMLAND);
  });

  spec('EDIT-102', 'a moved crop takes its own farmland along and leaves farmland laid before it', () => {
    const w = world();
    const at = w.openGround(6, 3);
    let id = '';
    gesture(w, () => { id = w.place(CROP, at.x, at.y).id!; });
    expect(gesture(w, () => moveTo(w, id, { x: at.x + 2, y: at.y }))).toEqual([]);
    expect(farmlandAt(w.state, at)).toBeUndefined();
    expect(farmlandAt(w.state, { x: at.x + 2, y: at.y })).toBeDefined();
    expect(farmPlotsUsed(w.state)).toBe(1);

    gesture(w, () => { expect(w.place(FARMLAND, at.x + 4, at.y).ok).toBe(true); });
    gesture(w, () => moveTo(w, id, { x: at.x + 4, y: at.y }));
    gesture(w, () => moveTo(w, id, { x: at.x, y: at.y }));
    expect(farmlandAt(w.state, { x: at.x + 4, y: at.y })?.catalogId).toBe(FARMLAND);
    expect(farmlandAt(w.state, { x: at.x + 2, y: at.y })).toBeUndefined();
  });

  spec('EDIT-102', 'farmland is laid on grass only', () => {
    const w = world();
    const { cells } = w.state;
    const sand = cells.flatMap((row, y) => row.map((cell, x) => ({ cell, x, y }))).find(({ cell }) => isSandZone(cell.zone) && !cell.terrain)!;
    expect(sand, 'the planet has bare sand').toBeDefined();
    expect(w.place(FARMLAND, sand.x, sand.y).refusedBy).toContain('V-ZONE-01');
  });
});

describe('the farm-plot limit and what stands on farmland', () => {
  spec('V-FARM-01', 'only crops stand on farmland', () => {
    const w = world();
    const at = w.openGround(3, 3);
    expect(w.place(FARMLAND, at.x, at.y).ok).toBe(true);
    expect(w.place(FLOWER, at.x, at.y).refusedBy).toContain('V-FARM-01');
    expect(farmlandAt(w.state, at)?.catalogId).toBe(FARMLAND);
    expect(w.place(CROP, at.x, at.y).ok).toBe(true);
  });

  spec('V-FARM-01', 'farmland and crops needing a new plot are refused past the limit, a crop on a plot is not', () => {
    const w = world();
    const at = w.openGround(8, 3);
    w.state.farmPlotLimit = 2;
    expect(w.place(FARMLAND, at.x, at.y).ok).toBe(true);
    gesture(w, () => { expect(w.place(CROP, at.x + 2, at.y).ok).toBe(true); });
    expect(farmPlotsUsed(w.state)).toBe(2);
    expect(w.place(FARMLAND, at.x + 4, at.y).refusedBy).toContain('V-FARM-01');
    expect(w.place(CROP, at.x + 6, at.y).refusedBy).toContain('V-FARM-01');
    expect(w.place(CROP, at.x, at.y).ok).toBe(true);
    delete w.state.farmPlotLimit;
    expect(w.place(FARMLAND, at.x + 4, at.y).ok).toBe(true);
  });

  spec('V-FARM-02', 'farmland taken from under a crop is laid again with the stroke', () => {
    const w = world();
    const at = w.openGround(3, 3);
    gesture(w, () => { w.place(FARMLAND, at.x, at.y); w.place(CROP, at.x, at.y); });
    expect(gesture(w, () => { w.sandbox.execute(removeObjectCommand(farmlandAt(w.state, at)!)); })).toEqual([]);
    expect(farmlandAt(w.state, at)).toBeDefined();
    expect(farmPlotsUsed(w.state)).toBe(1);
  });

  spec('V-FARM-02', 'a crop the plot limit leaves without farmland is refused with the stroke', () => {
    const w = world();
    const at = w.openGround(4, 3);
    gesture(w, () => { w.place(CROP, at.x, at.y); });
    w.state.farmPlotLimit = 1;
    const before = w.fingerprint();
    // Two crops on one plot's worth: the first takes the last plot, so the second is left bare.
    expect(gesture(w, () => {
      w.sandbox.execute(removeObjectCommand(farmlandAt(w.state, at)!));
      w.place(FARMLAND, at.x + 2, at.y);
    })).toEqual(['V-FARM-02']);
    expect(w.fingerprint()).toBe(before);
  });
});
