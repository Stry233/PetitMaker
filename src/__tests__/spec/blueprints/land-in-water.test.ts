/** Land in water: a blueprint of an islet that holds no pond of its own, dropped into water the map
 *  already has. It turns that water into ground level with it, rounds its shore, leaves dry ground
 *  alone, and gives the water back when the placement is undone, moved or taken back. */
import { describe, expect } from 'vitest';
import { getCell } from '../../../core/model/grid-model';
import { mapGroups } from '../../../core/model/placed-group';
import type { BlueprintCell } from '../../../core/model/blueprint';
import { createDefaultRegistry } from '../../../rules';
import { isLegalMap } from '../../../rules/legality';
import { decodeBlueprints, encodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { buildSaveFile } from '../../../io/save/json-codec';
import { encodeBlueprintPayload } from '../../../io/share';
import { decodeBlueprintPayload } from '../../../io/share/codec/blueprint-payload';
import { useEditorStore } from '../../../state/store';
import {
  movedPlacement, placeBlueprint, previewBlueprint, previewGroupAt, mapWithout, relayGroup, takeBackGroup, turnedPlacement, type BlueprintBody,
} from '../../../tools/blueprint';
import type { Corners, MacroCoord } from '../../../core/model/types';
import { deserialize } from '../../_support/save-file';
import { spec } from '../../_support/spec';
import { rect, TerrainType, type SpecWorld } from '../_world';
import { plain, shift } from './_blueprints';

const S = 'square', F = 'fan';
const land = (...corners: string[]): BlueprintCell => ({ type: TerrainType.None, rise: 0,
  ...(corners.length ? { corners: corners as unknown as Corners } : null) });
const notch = (...corners: string[]): BlueprintCell => ({ ...land(...corners), patchOnly: true });

/** A plus of twelve cells with every outer corner rounded, and its top-left notch filled in. */
const PLUS: BlueprintBody = {
  w: 3, h: 3, objects: [],
  cells: [
    notch(S, S, S, F), land(F, S, S, S), land(S, F, S, S), null,
    land(F, S, S, S), land(), land(), land(S, F, S, S),
    land(S, S, F, S), land(), land(), land(S, S, S, F),
    null, land(S, S, F, S), land(S, S, S, F), null,
  ],
};
const SEED = { blueprint: 'plus', name: 'Plus', origin: null };
const HERE = { quarters: 0 } as const;

/** A plain `layers` high whose middle, 14 by 10, is water level with it; `at` is a frame's top-left well inside. */
function lake(layers: number): { w: SpecWorld; at: MacroCoord } {
  const { w, at } = plain(layers, 20);
  const out = w.stroke(rect(at, 14, 10), TerrainType.Water, layers);
  if (!out.ok) throw new Error(`lake refused: ${out.refusedBy.join(', ')}`);
  return { w, at: shift(at, 3, 3) };
}
/** Every terrain cell of the map, as text. */
const ground = (w: SpecWorld): string => JSON.stringify(w.state.cells.map((row) => row.map((c) => c.terrain)));
/** How many cells round `at` hold no water. */
const dry = (w: SpecWorld, at: MacroCoord): number => rect(shift(at, -1, -1), 6, 6).filter((c) => on(w, c)?.type !== TerrainType.Water).length;
/** What the map holds at `c`, cuts included. */
const on = (w: SpecWorld, c: MacroCoord) => getCell(w.state.cells, c.x, c.y)?.terrain ?? null;
const door = (w: SpecWorld) => w.sandbox.door();

describe('land in water', () => {
  for (const layers of [0, 2]) {
    spec('BLUE-16', `stands level with a lake ${layers} up, its shore rounded, and one undo gives the lake back`, () => {
      const { w, at } = lake(layers);
      const before = ground(w);
      const preview = previewBlueprint(door(w), PLUS, { at, ...HERE });
      expect(preview.base).toBe(layers);
      expect(preview.blocked).toEqual([]);
      expect(preview.cells).toHaveLength(13);
      const out = placeBlueprint(door(w), PLUS, { at, ...HERE }, SEED);
      expect(out.skips.ground).toBe(0);
      expect(dry(w, at)).toBe(12);
      const rounded = on(w, shift(at, 1, 0));
      expect(rounded).toEqual({ type: layers ? TerrainType.Mountain : TerrainType.None, elevation: layers, corners: [F, S, S, S] });
      expect(on(w, at)).toEqual({ type: TerrainType.Water, elevation: layers, corners: [S, S, S, F] });
      expect(on(w, shift(at, 3, 0))).toEqual({ type: TerrainType.Water, elevation: layers });
      expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
      w.undo();
      expect(ground(w)).toBe(before);
    });

    spec('BLUE-16', `moves, turns and is taken back whole from a lake ${layers} up`, () => {
      const { w, at } = lake(layers);
      const before = ground(w);
      placeBlueprint(door(w), PLUS, { at, ...HERE }, SEED);
      const laid = ground(w);
      const to = shift(at, 5, 1);
      const group = () => mapGroups(w.state)[0]!;
      const preview = previewGroupAt(door(w), mapWithout(w.state, group()), group(), movedPlacement(to));
      expect([preview.cells.length, preview.blocked.length]).toEqual([13, 0]);
      relayGroup(door(w), group(), movedPlacement(to));
      expect(dry(w, to)).toBe(12);
      expect(rect(at, 4, 4).every((c) => on(w, c)?.type === TerrainType.Water)).toBe(true);
      expect(on(w, to)?.corners).toEqual([S, S, S, F]);
      relayGroup(door(w), group(), movedPlacement(at));
      expect(ground(w)).toBe(laid);
      for (let i = 0; i < 4; i++) relayGroup(door(w), group(), turnedPlacement(group(), 1));
      expect(ground(w)).toBe(laid);
      expect(takeBackGroup(door(w), group())).toBe(true);
      expect(ground(w)).toBe(before);
      expect(mapGroups(w.state)).toEqual([]);
    });
  }

  spec('BLUE-16', 'lays nothing on dry ground', () => {
    const { w, at } = plain(1);
    const before = ground(w);
    const out = placeBlueprint(door(w), PLUS, { at, ...HERE }, SEED);
    expect([out.cells, out.skips.ground]).toEqual([[], 0]);
    expect(ground(w)).toBe(before);
  });

  spec('BLUE-16', 'is rounded in a pond the blueprint brings itself, on dry ground', () => {
    const { w, at } = plain(0);
    const before = ground(w);
    const water: BlueprintCell = { type: TerrainType.Water, rise: 0 };
    const body: BlueprintBody = { w: 2, h: 2, objects: [], cells: [water, water, water, water, land(F, F, F, F), water, water, water, water] };
    const out = placeBlueprint(door(w), body, { at, ...HERE }, SEED);
    expect(out.skips.ground).toBe(0);
    expect(on(w, shift(at, 1, 1))).toEqual({ type: TerrainType.None, elevation: 0, corners: [F, F, F, F] });
    const laid = ground(w);
    relayGroup(door(w), mapGroups(w.state)[0]!, movedPlacement(shift(at, 5, 0)));
    relayGroup(door(w), mapGroups(w.state)[0]!, movedPlacement(at));
    expect(ground(w)).toBe(laid);
    takeBackGroup(door(w), mapGroups(w.state)[0]!);
    expect(ground(w)).toBe(before);
  });

  spec('BLUE-16', 'reaches over a bank as a headland, square where no water meets it', () => {
    const { w, at } = lake(0);
    const bank = shift(at, -5, 0);
    const out = placeBlueprint(door(w), PLUS, { at: bank, ...HERE }, SEED);
    expect(out.skips.ground).toBe(0);
    expect(on(w, shift(bank, 3, 1))?.corners).toEqual([S, F, S, S]);
    expect(on(w, shift(bank, 1, 0))).toBeNull();
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  spec('BLUE-16', 'keeps clear of what stands on the water, and leaves another height alone', () => {
    const { w, at } = lake(0);
    placeBlueprint(door(w), PLUS, { at, ...HERE }, SEED);
    const first = ground(w);
    // Over the first islet's own rounded shore: nothing of that shore changes.
    placeBlueprint(door(w), PLUS, { at: shift(at, 2, 0), ...HERE });
    for (const c of rect(at, 4, 4)) expect(on(w, c), `${c.x},${c.y}`).toEqual(JSON.parse(first)[c.y][c.x]);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  spec('BLUE-16', 'comes back from a map file as the same group, which still gives the water back', () => {
    const { w, at } = lake(0);
    const before = ground(w);
    placeBlueprint(door(w), PLUS, { at, ...HERE }, SEED);
    const json = JSON.stringify(buildSaveFile(w.state));
    const back = deserialize(json, w.state.template);
    expect(mapGroups(back)[0]!.cells).toEqual(mapGroups(w.state)[0]!.cells);
    useEditorStore.getState().loadMap(back, createDefaultRegistry());
    const without = mapWithout(back, mapGroups(back)[0]!);
    expect(JSON.stringify(without.cells.map((row) => row.map((c) => c.terrain)))).toBe(before);
    expect(getCell(back.cells, at.x + 1, at.y + 1)?.terrain ?? null).toBeNull();
  });

  spec('BLUE-16', 'survives a blueprint file and a share code, and refuses land off the water', async () => {
    const record: BlueprintRecord = {
      id: 'plus-1', name: 'Plus', author: 'me', origin: null, folder: null, savedAt: 1, appVersion: 'test', body: PLUS,
      thumbs: { flat: '', lifted: '' },
    };
    const text = encodeBlueprints([record]);
    const file = decodeBlueprints(text);
    if ('error' in file) throw new Error(file.error);
    expect(file.records[0]!.body).toEqual(PLUS);
    const { payload } = await encodeBlueprintPayload([record], { appVersion: 'test' });
    const shared = await decodeBlueprintPayload(payload);
    const cells = shared.file.records[0]!.body.cells;
    expect(cells.map((c) => c && [c.type, !!c.patchOnly])).toEqual(PLUS.cells.map((c) => c && [c.type, !!c.patchOnly]));
    expect(decodeBlueprints(text.replace('t0:0', 't0:1'))).toHaveProperty('error');
    // A cut that leaves none of the water, and one that rounds nothing, in either carrier.
    for (const corners of [['empty', 'empty', 'empty', 'empty'], [S, S, S, S]]) {
      const cells = PLUS.cells.map((c, i) => (i === 0 ? notch(...corners) : c));
      const bad = { ...record, body: { ...PLUS, cells } };
      expect(decodeBlueprints(encodeBlueprints([bad]))).toHaveProperty('error');
      const share = async () => decodeBlueprintPayload((await encodeBlueprintPayload([bad], { appVersion: 'test' })).payload);
      await expect(share()).rejects.toThrow();
    }
  });
});
