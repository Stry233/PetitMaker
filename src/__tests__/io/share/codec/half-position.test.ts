// Half-cell positions use dedicated model variants. Whole-cell maps keep the compact variants,
// while half-cell maps must round-trip exact coordinates through both the codec and image path.
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { encodeMapPayload, decodeMapPayload, __setMixFrame } from '../../../../io/share/codec/payload';
import { createGridState, holdsBase } from '../../../../core/model/planet/template';
import { canonicalize, canonicalBytes } from '../../../../io/save/canonical';
import { encodeMap, decodeMap, MODEL_VARIANTS, modelCanRepresent } from '../../../../io/share/codec/map-coder';
import { RangeEncoder, RangeDecoder } from '../../../../io/share/codec/bitio';
import { tokensOf, parseToken } from '../../../../io/share/codec/grid-io';
import { getMapTemplate } from '../../../../config/maps';
import { buildShareCode, importFromRaster } from '../../../../io/share';
import { CURRENT_VERSION } from '../../../../io/save/format';
import { TerrainType, type Rotation } from '../../../../core/model/types';
import type { GridState } from '../../../../core/model/types';
import type { SaveObject } from '../../../../io/save/format';
import { exportable } from '../../../_support/exportable';
import { halfAnchored } from '../../../_support/legal-maps';
import { createDefaultRegistry } from '../../../../rules';

// These tests hold frames 3 to 9: how each is laid out, read and refused. The writer still writes them
// for a map frame 10 refuses, which this switch stands in for; frame 10 has its own tests (`mix-frame.test.ts`).
beforeEach(() => __setMixFrame(false));
afterEach(() => __setMixFrame(true));


const META = { appVersion: 'half-pin', saveVersion: 1 };

const unhex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

function place(
  s: GridState, id: string, catalogId: string,
  pose: { x: number; y: number; rotation: Rotation; elevation: number; spanLength?: number },
): void {
  const { x, y, rotation, elevation, spanLength } = pose;
  s.objects.set(id, {
    id, catalogId, position: { x, y }, rotation, elevation,
    ...(spanLength !== undefined ? { spanLength } : {}),
  });
}

/** Fixed whole-cell fixture independent of generator output. */
function wholeMap(): GridState {
  const s = createGridState(getMapTemplate('hexia'));
  for (let y = 20; y < 26; y++) for (let x = 20; x < 28; x++) {
    s.cells[y]![x]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
  }
  for (let x = 30; x < 34; x++) s.cells[24]![x]!.terrain = { type: TerrainType.Water, elevation: 0 };
  place(s, 'a', 'tree-ginkgo', { x: 18, y: 18, rotation: 0, elevation: 0 });
  place(s, 'b', 'path-garden-stone', { x: 19, y: 19, rotation: 0, elevation: 0 });
  place(s, 'c', 'bridge-plank', { x: 29, y: 24, rotation: 90, elevation: 0, spanLength: 4 });
  place(s, 'd', 'ramp-plank', { x: 20, y: 27, rotation: 180, elevation: 2 });
  return s;
}

describe('share codec: half positions are additive', () => {
  it('decodes the pinned pre-mask frame 4 bytes', async () => {
    const bytes = unhex('5032040001056865786961fd3134f1608676390b00010868616c662d70696e74cb594a33adc19c6f761a4551f77c4e5cd6f16ab700cf52a1e5405b5d1a920f0000000000000344927b32bc639534e56b6a2c4ab69c73f633d9fbdab19376000c66d4970d587d0f00000000000000011b7de923f0005597ce127d6bb1f38e7828b110f000000000');
    const decoded = await decodeMapPayload(bytes);
    // The pinned frame predates the layer-1 mountain under the plaza, so that terrain is cleared before comparing.
    const then = wholeMap();
    then.cells.forEach((row, y) => row.forEach((cell, x) => { if (cell.terrain && holdsBase(then.template, x, y, cell)) cell.terrain = null; }));
    expect(canonicalBytes(decoded.canonical)).toEqual(canonicalBytes({ ...canonicalize(then), version: 1 }));
  });

  it('returns a map with no half position exactly', async () => {
    const state = wholeMap();
    const dec = await decodeMapPayload(await encodeMapPayload(state, null, META));
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('returns a half-anchored ramp and bridge exactly', async () => {
    const state = wholeMap();
    place(state, 'e', 'ramp-teak-stair', { x: 40.5, y: 30, rotation: 0, elevation: 1 });
    place(state, 'f', 'bridge-teak', { x: 44, y: 50.5, rotation: 90, elevation: 0, spanLength: 4 });
    place(state, 'g', 'ramp-plank', { x: 60.5, y: 60.5, rotation: 270, elevation: 2 });
    place(state, 'h', 'ramp-grassy', { x: 70.5, y: 60.5, rotation: 90, elevation: 1 });
    const dec = await decodeMapPayload(await encodeMapPayload(state, null, META));
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
    const by = new Map(dec.canonical.objects.map((o) => [o.catalogId, o]));
    expect([by.get('ramp-teak-stair')!.x, by.get('ramp-teak-stair')!.y]).toEqual([40.5, 30]);
    expect([by.get('bridge-teak')!.x, by.get('bridge-teak')!.y]).toEqual([44, 50.5]);
  });

  it('names a half-capable shape only when the map holds one', async () => {
    // The frame's fourth byte selects the model variant.
    const plain = await encodeMapPayload(wholeMap(), null, META);
    expect(MODEL_VARIANTS[plain[3]!]!.half).toBe(false);

    const state = wholeMap();
    place(state, 'e', 'ramp-teak-stair', { x: 40.5, y: 30, rotation: 0, elevation: 1 });
    const half = await encodeMapPayload(state, null, META);
    expect(MODEL_VARIANTS[half[3]!]!.half).toBe(true);
  });

  it('refuses a position a shape cannot carry', () => {
    const template = getMapTemplate('hexia');
    const cells = tokensOf(canonicalize(createGridState(getMapTemplate('hexia'))).cells).map(parseToken);
    const at = (x: number, y: number): SaveObject[] =>
      [{ id: 'o0', catalogId: 'ramp-plank', x, y, rotation: 0 }];
    const code = (objects: SaveObject[], variant: number) =>
      encodeMap(new RangeEncoder(), template, cells, objects, MODEL_VARIANTS[variant]!);
    // Whole-cell variants cannot store offsets; no variant supports quarter-cell positions.
    expect(modelCanRepresent(template, cells, at(10.5, 10), MODEL_VARIANTS[0]!)).toBe(false);
    expect(modelCanRepresent(template, cells, at(10.5, 10), MODEL_VARIANTS[2]!)).toBe(true);
    expect(() => code(at(10.5, 10), 0)).toThrow(/half/);
    expect(() => code(at(10.25, 10), 2)).toThrow(/half grid/);
  });

  it('costs nothing measurable per object to carry the half-capable shape', () => {
    // One adaptive symbol per object keeps the half-position flag below a quarter bit each here.
    const template = getMapTemplate('hexia');
    const cells = tokensOf(canonicalize(createGridState(getMapTemplate('hexia'))).cells).map(parseToken);
    const objects: SaveObject[] = [];
    for (let i = 0; i < 1000; i++) {
      objects.push({ id: `o${i}`, catalogId: 'tree-ginkgo', x: 20 + (i % 40), y: 20 + Math.floor(i / 40), rotation: 0 });
    }
    const size = (variant: number) => {
      const enc = new RangeEncoder();
      encodeMap(enc, template, cells, objects, MODEL_VARIANTS[variant]!);
      return enc.finish().length;
    };
    expect(size(2) - size(0)).toBeLessThan(objects.length / 8 / 4); // under a quarter bit each
  });

  it('carries a half anchor the whole way out and back', async () => {
    // Exercise image rendering, raster decoding, save loading, and import validation together.
    // The import holds the map to the rules, so the ramp and the bridge stand where the rules let them.
    const state = createGridState(getMapTemplate('hexia'));
    const rules = createDefaultRegistry();
    const ramp = halfAnchored(state, rules, 'ramp-teak-stair', 'e');
    state.objects.set(ramp.id, ramp);
    const bridge = halfAnchored(state, rules, 'bridge-teak', 'f', 'river');
    state.objects.set(bridge.id, bridge);
    const code = await buildShareCode(exportable(state), null, { ...META, saveVersion: CURRENT_VERSION }, 1600);
    const res = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(res.ok && res.warnings).toEqual([]);
    const objects = [...(res as { state: GridState }).state.objects.values()];
    expect(objects.find((o) => o.catalogId === 'ramp-teak-stair')!.position).toEqual(ramp.position);
    expect(objects.find((o) => o.catalogId === 'bridge-teak')!.position).toEqual(bridge.position);
  });

  it('carries a half anchor under both parities', () => {
    const template = getMapTemplate('hexia');
    const cells = tokensOf(canonicalize(createGridState(getMapTemplate('hexia'))).cells).map(parseToken);
    const objects: SaveObject[] = [
      { id: 'o0', catalogId: 'ramp-plank', x: 10.5, y: 11, rotation: 0 },
      { id: 'o1', catalogId: 'bridge-teak', x: 20, y: 21.5, rotation: 90, spanLength: 3 },
      { id: 'o2', catalogId: 'ramp-teak-stair', x: 30.5, y: 31.5, rotation: 180 },
    ];
    for (const v of [2, 3]) {
      const enc = new RangeEncoder();
      encodeMap(enc, template, cells, objects, MODEL_VARIANTS[v]!);
      const got = decodeMap(new RangeDecoder(enc.finish()), template, MODEL_VARIANTS[v]!);
      expect(got.objects.map((o) => `${o.catalogId}@${o.x},${o.y}`).sort())
        .toEqual(objects.map((o) => `${o.catalogId}@${o.x},${o.y}`).sort());
    }
  });
});
