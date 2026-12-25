// A share code names an item by its catalog index; past 254 the index escapes to a wider field.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { SHARE_CATALOG_LIMIT, writeCatalogIndex, readCatalogIndex } from '../../../../io/share/codec/catalog-order';
import { RangeEncoder, RangeDecoder, TreeModel, encodeTree, decodeTree } from '../../../../io/share/codec/bitio';
import { ByteWriter, ByteReader } from '../../../../io/share/codec/bytes';
import { encodeMapPayload, decodeMapPayload, __setMixFrame } from '../../../../io/share/codec/payload';
import { canonicalize, canonicalBytes } from '../../../../io/save/canonical';
import { recordFootprints } from '../../../../io/save/admission/footprints';
import { __setCatalogItem, getCatalogItem } from '../../../../state/catalog/catalog';
import { sha256 } from '../../../../platform/device/sha256';
import { MAP_TEMPLATES } from '../../../../config/maps';
import { makeState } from '../../../_support/map-state';
import type { GridState } from '../../../../core/model/types';

// These tests hold frames 3 to 9: how each is laid out, read and refused. The writer still writes them
// for a map frame 10 refuses, which this switch stands in for; frame 10 has its own tests (`mix-frame.test.ts`).
beforeEach(() => __setMixFrame(false));
afterEach(() => __setMixFrame(true));


// No real item sits past index 254 yet, so this file's order pads the list to its full capacity and
// moves a few real items to the indices under test. `ids` stays mutable so a test can shorten it.
const order = vi.hoisted(() => ({ ids: [] as string[], at: {} as Record<string, number> }));
vi.mock('../../../../io/share/codec/catalog-order', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../io/share/codec/catalog-order')>();
  order.at = {
    'flower-daisy': 0, 'flower-rose': 254, 'building-myhouse': 255, 'shrub': 256,
    'building-pine-cabin': real.SHARE_CATALOG_LIMIT - 1,
  };
  const byIndex = new Map(Object.entries(order.at).map(([id, i]) => [i, id]));
  order.ids.push(...Array.from({ length: real.SHARE_CATALOG_LIMIT }, (_, i) => byIndex.get(i) ?? `padding-${i}`));
  return { ...real, SHARE_CATALOG_ORDER: order.ids, shareCatalogIndex: (id: string) => order.ids.indexOf(id) };
});

const META = { appVersion: '1.0-test', saveVersion: 3 };
const TOP = 1278;
const INDICES = [0, 254, 255, 256, TOP];

/** Codes `indices` as the map stream does: the 8-bit tree, then past the escape a 10-bit one. */
function mapStreamRoundTrip(indices: readonly number[]): { bytes: Uint8Array; read: number[] } {
  const enc = new RangeEncoder();
  const [low, high] = [new TreeModel(8), new TreeModel(10)];
  for (const i of indices) writeCatalogIndex(i, (v) => encodeTree(enc, low, v), (v) => encodeTree(enc, high, v));
  const bytes = enc.finish();
  const dec = new RangeDecoder(bytes);
  const [readLow, readHigh] = [new TreeModel(8), new TreeModel(10)];
  const read = indices.map(() => readCatalogIndex(() => decodeTree(dec, readLow), () => decodeTree(dec, readHigh)));
  return { bytes, read };
}

/** Codes `index` as frame 8 does: a u8, then past the escape a u16. */
function frameFields(index: number): number[] {
  const w = new ByteWriter();
  writeCatalogIndex(index, (v) => w.u8(v), (v) => w.u16(v));
  return [...w.toBytes()];
}

/** A map on a registered synthetic planet holding each placed item on its own cell. */
function mapOfPlacedItems(): GridState {
  const state = makeState(32, 32);
  MAP_TEMPLATES[state.template.id] = state.template;
  Object.keys(order.at).forEach((catalogId, k) => {
    state.objects.set(`o${k}`, { id: `o${k}`, catalogId, position: { x: 2 + 6 * k, y: 2 + 6 * k }, rotation: 0, elevation: 0 });
  });
  return state;
}

const u16At = (frame: Uint8Array, at: number) => frame[at]! | (frame[at + 1]! << 8);

/** Where a frame-8 payload's footprints record and content hash sit. */
function footprintsRange(frame: Uint8Array): { hashAt: number; lengthAt: number; start: number; end: number } {
  let at = 5;
  at += 1 + frame[at]!; // template id
  at += 8; // template and catalog hashes
  at += 1 + frame[at]!; // provenance record
  const hashAt = at;
  at += 32;
  at += 2 + u16At(frame, at); // generation note
  for (let k = 0; k < 4; k++) {
    // Annotations, notes, planet and planet cells: this file's maps have none, so the hash skips them.
    if (u16At(frame, at) !== 0) throw new Error('fixture frame must hold no record before the footprints');
    at += 2;
  }
  return { hashAt, lengthAt: at, start: at + 2, end: at + 2 + u16At(frame, at) };
}

/** `frame` with its footprints record replaced by `record` and its content hash made to match. */
async function withFootprints(frame: Uint8Array, record: readonly number[]): Promise<Uint8Array> {
  const { hashAt, lengthAt, start, end } = footprintsRange(frame);
  const out = new Uint8Array(frame.length - (end - start) + record.length);
  out.set(frame.subarray(0, lengthAt));
  out[lengthAt] = record.length & 0xff;
  out[lengthAt + 1] = record.length >>> 8;
  out.set(record, start);
  out.set(frame.subarray(end), start + record.length);
  // The content hash input: each part u32-length-prefixed, the canonical map first and the footprints last.
  const empty = new Uint8Array(0);
  const parts = [canonicalBytes((await decodeMapPayload(frame)).canonical), empty, empty, empty, empty, Uint8Array.from(record)];
  const content = new Uint8Array(parts.reduce((n, b) => n + 4 + b.length, 0));
  let at = 0;
  for (const b of parts) {
    new DataView(content.buffer).setUint32(at, b.length, true);
    content.set(b, at + 4);
    at += 4 + b.length;
  }
  out.set(await sha256(content), hashAt);
  return out;
}

describe('share catalog index escape', () => {
  it('codes every index below 255 in the one 8-bit field, byte for byte as without the escape', () => {
    const below = Array.from({ length: 255 }, (_, i) => i);
    const plain = new RangeEncoder();
    const tree = new TreeModel(8);
    for (const i of below) encodeTree(plain, tree, i);
    const { bytes, read } = mapStreamRoundTrip(below);
    expect(bytes).toEqual(plain.finish());
    expect(read).toEqual(below);
    for (const i of below) expect(frameFields(i)).toEqual([i]);
  });

  it('round-trips indices 0, 254, 255, 256 and the top through the map stream fields', () => {
    expect(mapStreamRoundTrip(INDICES).read).toEqual(INDICES);
    expect(mapStreamRoundTrip([...INDICES].reverse()).read).toEqual([...INDICES].reverse());
  });

  it('round-trips indices 0, 254, 255, 256 and the top through the frame 8 fields', () => {
    expect(INDICES.map(frameFields)).toEqual([[0], [254], [255, 0, 0], [255, 1, 0], [255, 0xff, 0x03]]);
    const w = new ByteWriter();
    for (const i of INDICES) writeCatalogIndex(i, (v) => w.u8(v), (v) => w.u16(v));
    const r = new ByteReader(w.toBytes());
    expect(INDICES.map(() => readCatalogIndex(() => r.u8(), () => r.u16()))).toEqual(INDICES);
    expect(r.remaining()).toBe(0);
  });

  it('holds 1279 entries at both sites and writes no index past them', () => {
    expect(SHARE_CATALOG_LIMIT).toBe(TOP + 1);
    // The top fills the map stream's 10-bit field; frame 8's u16 holds it with room to spare.
    expect(mapStreamRoundTrip([SHARE_CATALOG_LIMIT - 1]).read).toEqual([SHARE_CATALOG_LIMIT - 1]);
    expect(frameFields(SHARE_CATALOG_LIMIT - 1)).toEqual([255, 0xff, 0x03]);
    for (const bad of [SHARE_CATALOG_LIMIT, -1, 1.5]) {
      expect(() => writeCatalogIndex(bad, () => {}, () => {}), String(bad)).toThrow(RangeError);
    }
  });
});

describe('share codes naming items past index 254', () => {
  it('read back exactly, with frame 8 naming its items through the escape', async () => {
    const state = mapOfPlacedItems();
    const frame = await encodeMapPayload(state, null, META);
    const dec = await decodeMapPayload(frame);
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
    expect(dec.canonical.objects.map((o) => order.at[o.catalogId]).sort((a, b) => a! - b!)).toEqual(INDICES);

    const recorded = recordFootprints(Object.keys(order.at))!;
    expect(Object.keys(recorded)).toEqual(['building-myhouse', 'building-pine-cabin']);
    expect(frame[2]).toBe(8);
    const { start, end } = footprintsRange(frame);
    expect([...frame.subarray(start, end)]).toEqual([
      255, 0, 0, ...recorded['building-myhouse']!,
      255, 0xff, 0x03, ...recorded['building-pine-cabin']!,
    ]);
    expect(dec.footprints).toEqual(recorded);
  });

  it('refuses a map stream naming an item past the list as damage', async () => {
    const frame = await encodeMapPayload(mapOfPlacedItems(), null, META);
    const cut = order.ids.splice(TOP);
    try {
      await expect(decodeMapPayload(frame)).rejects.toMatchObject({ code: 'corrupt', message: expect.stringMatching(/catalog index out of range/) });
    } finally {
      order.ids.push(...cut);
    }
    await expect(decodeMapPayload(frame)).resolves.toBeDefined();
  });

  it('refuses a footprints record naming an item past the list, or cut inside an entry, as damage', async () => {
    const frame = await encodeMapPayload(mapOfPlacedItems(), null, META);
    const [w, h] = recordFootprints(['building-pine-cabin'])!['building-pine-cabin']!;
    // The rewrite itself is sound: the same entry, alone, reads back.
    const alone = await decodeMapPayload(await withFootprints(frame, [255, 0xff, 0x03, w, h]));
    expect(alone.footprints).toEqual({ 'building-pine-cabin': [w, h] });

    for (const record of [[255, 0x00, 0x04, w, h], [255, 0xff, 0xff, w, h]]) {
      await expect(decodeMapPayload(await withFootprints(frame, record)), String(record))
        .rejects.toMatchObject({ code: 'corrupt', message: expect.stringMatching(/unknown item/) });
    }
    for (const record of [[255], [255, 0xff], [255, 0xff, 0x03, w]]) {
      await expect(decodeMapPayload(await withFootprints(frame, record)), String(record))
        .rejects.toMatchObject({ code: 'corrupt', message: expect.stringMatching(/Malformed footprints record/) });
    }
  });
});

describe('the footprints record', () => {
  it('writes a side with a half cell as the flag and twice the side, and reads it back', async () => {
    const original = getCatalogItem('flower-daisy')!;
    try {
      __setCatalogItem({ ...original, width: 1.5, height: 0.5, traits: [...original.traits, { type: 'halfStep' }] });
      const state = makeState(32, 32);
      MAP_TEMPLATES[state.template.id] = state.template;
      state.objects.set('one', { id: 'one', catalogId: 'flower-daisy', position: { x: 3, y: 3 }, rotation: 0, elevation: 0 });
      const frame = await encodeMapPayload(state, null, META);
      const { start, end } = footprintsRange(frame);
      expect([...frame.subarray(start, end)]).toEqual([order.at['flower-daisy'], 0x80 | 3, 0x80 | 1]);
      expect((await decodeMapPayload(frame)).footprints).toEqual({ 'flower-daisy': [1.5, 0.5] });
    } finally {
      __setCatalogItem(original);
    }
  });
});
