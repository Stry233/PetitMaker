import { describe, it, expect, vi } from 'vitest';
import { encodeMapPayload, decodeMapPayload } from '../../../../io/share/codec/payload';
import { canonicalize, canonicalBytes } from '../../../../io/save/canonical';
import { sha256 } from '../../../../platform/device/sha256';
import { CompressionMethod, deflate, inflate } from '../../../../io/share/codec/zlib';
import { createGridState } from '../../../../core/model/planet/template';
import { makeState } from '../../../_support/map-state';
import { getMapTemplate, MAP_TEMPLATES } from '../../../../config/maps';
import { TerrainType } from '../../../../core/model/types';
import { CellZone } from '../../../../core/game/zones';
import { MODEL_VARIANTS } from '../../../../io/share/codec/map-coder';
import type { GridState } from '../../../../core/model/types';
import type { AnnotationsState } from '../../../../core/model/annotation/annotations';
import { defaultConfig, type GenerateConfig } from '../../../../tools/generation/recipe';

// A reader fault on demand: template resolution throws an ordinary TypeError while `fault.on` holds.
const fault = vi.hoisted(() => ({ on: false }));
vi.mock('../../../../config/maps/resolve', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../config/maps/resolve')>();
  return {
    ...real,
    resolveTemplate: (...args: Parameters<typeof real.resolveTemplate>) => {
      if (fault.on) throw new TypeError('reader fault');
      return real.resolveTemplate(...args);
    },
  };
});

// Register each synthetic test template so codec lookups use its current dimensions.
function registerSynthetic(state: GridState): GridState {
  MAP_TEMPLATES[state.template.id] = state.template;
  return state;
}

const META = { appVersion: '1.0-test', saveVersion: 3 };
// Frozen frame 4 output from the title-writing encoder for an empty hexia map.
const TITLED_FRAME = 'UDIEAAEFaGV4aWH9MTTxYIZ2ORwMAwgxLjAtdGVzdMA+pWoMUml2ZXIgZ2FyZGVuImORXyjzweenS9Daf97mj015JNQfV7RQbP0gTTWuQwUAAAAAAAAAAAAAAAAAAAA=';

function annotations(): AnnotationsState {
  return {
    items: [
      { kind: 'measure', id: 'm1', flipped: true, points: [{ x: 1, y: 4 }, { x: 84, y: 4 }], color: '#FFB347' },
      { kind: 'zone', id: 'z1', cells: [{ x: 2, y: 3 }, { x: 3, y: 3 }], color: '#FF8A7A', tag: 'homes', num: 1, size: 'm' },
      { kind: 'chip', id: 't1', x: 5.5, y: 6, tag: 'plaza', size: 'l', color: '#FFB347' },
      { kind: 'route', id: 'r1', points: [{ x: 1, y: 1 }, { x: 4.5, y: 2, hx: 1.5, hy: -0.5 }], color: '#2FBF9B', dashed: true },
    ],
    visible: false,
    locked: true,
  };
}

/** A fresh Hexia as maps were encoded before the mountain under its plaza was map terrain. */
function bareHexia(): GridState {
  const state = createGridState(getMapTemplate('hexia'));
  for (const row of state.cells) for (const cell of row) cell.terrain = null;
  return state;
}

/** Convert an annotation-free frame 4 payload into the frame 3 layout and hash contract. */
async function asFrame3(frame4: Uint8Array, state: GridState): Promise<Uint8Array> {
  let offset = 5;
  offset += 1 + frame4[offset]!; // template id
  offset += 8; // template and catalog hashes
  offset += 1 + frame4[offset]!; // provenance record
  const hashOffset = offset;
  offset += 32;
  const noteLength = frame4[offset]! | (frame4[offset + 1]! << 8);
  offset += 2 + noteLength;
  const annotationLength = frame4[offset]! | (frame4[offset + 1]! << 8);
  if (annotationLength !== 0) throw new Error('frame 3 fixture must not contain annotations');

  const frame3 = new Uint8Array(frame4.length - 2);
  frame3.set(frame4.subarray(0, offset));
  frame3.set(frame4.subarray(offset + 2), offset);
  frame3[2] = 3;
  frame3.set(await sha256(canonicalBytes({ ...canonicalize(state), version: frame4[4]! })), hashOffset);
  return frame3;
}

function annotationBlobRange(frame: Uint8Array): { lengthOffset: number; start: number; end: number } {
  let offset = 5;
  offset += 1 + frame[offset]!;
  offset += 8;
  offset += 1 + frame[offset]!;
  offset += 32;
  const noteLength = frame[offset]! | (frame[offset + 1]! << 8);
  offset += 2 + noteLength;
  const lengthOffset = offset;
  const length = frame[offset]! | (frame[offset + 1]! << 8);
  const start = offset + 2;
  return { lengthOffset, start, end: start + length };
}

describe('payload frame', () => {
  it('omits supplied titles from new payloads without changing the frame version', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const meta = { ...META, createdAt: '2026-09-12T12:00:00.000Z' };
    const oldCallerMeta = { ...meta, title: 'River garden' };
    const bytes = await encodeMapPayload(state, null, oldCallerMeta);
    expect(bytes).toEqual(await encodeMapPayload(state, null, meta));
    expect(bytes[2]).toBe(4);
    expect(bytes.length).toBe(170 - 1 - new TextEncoder().encode(oldCallerMeta.title).length);
    expect((await decodeMapPayload(bytes)).provenance).toEqual({ ...meta, aiUsed: false, proceduralUsed: false });
  });

  it.each([3, 4])('reads titles in older frame %i records without changing the imported map', async version => {
    const state = bareHexia();
    const frozen = Uint8Array.from(atob(TITLED_FRAME), char => char.charCodeAt(0));
    const bytes = version === 3 ? await asFrame3(frozen, state) : frozen;
    const decoded = await decodeMapPayload(bytes);
    expect(decoded.provenance).toEqual({ ...META, createdAt: '2026-09-12T12:00:00.000Z', title: 'River garden', aiUsed: false, proceduralUsed: false });
    expect(canonicalBytes(decoded.canonical)).toEqual(canonicalBytes({ ...canonicalize(state), version: 1 }));
  });

  it('carries the map title and description in frame 5, reads them back, and stays at frame 4 without them', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const bare = await encodeMapPayload(state, null, META);
    expect(bare[2]).toBe(4);
    state.notes = { title: 'River garden 河畔花园', description: 'A quiet bend with three homes.' };
    const bytes = await encodeMapPayload(state, null, META);
    expect(bytes[2]).toBe(5);
    const decoded = await decodeMapPayload(bytes);
    expect(decoded.notes).toEqual(state.notes);
    expect(canonicalBytes(decoded.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('a tampered notes record fails the content hash', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    state.notes = { title: 'River garden' };
    const bytes = await encodeMapPayload(state, null, META);
    const at = bytes.indexOf(new TextEncoder().encode('River')[0]!, 40);
    const tampered = Uint8Array.from(bytes);
    tampered[at] = tampered[at]! ^ 0x01;
    await expect(decodeMapPayload(tampered)).rejects.toMatchObject({ code: 'corrupt' });
  });

  it('lets a fault in the decoder through instead of reporting it as a refused input', async () => {
    const bytes = await encodeMapPayload(createGridState(getMapTemplate('hexia')), null, META);
    fault.on = true;
    try {
      await expect(decodeMapPayload(bytes)).rejects.toBeInstanceOf(TypeError);
    } finally {
      fault.on = false;
    }
  });

  it('fresh map, its plaza on its mountain, round-trips tiny (< 160 B) and hash-exact', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const bytes = await encodeMapPayload(state, null, META);
    expect(bytes.length).toBeLessThan(160);
    const dec = await decodeMapPayload(bytes);
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });
  it('treats an empty annotation layer as the annotation-free frame 4 case', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    state.annotations = { items: [], visible: false, locked: true };
    const bytes = await encodeMapPayload(state, null, META);
    expect(bytes[2]).toBe(4);
    expect((await decodeMapPayload(bytes)).annotations).toBeUndefined();
  });
  it('round-trips every annotation kind and the layer state', async () => {
    const state = registerSynthetic(makeState(12, 12));
    state.annotations = annotations();
    const dec = await decodeMapPayload(await encodeMapPayload(state, null, META));
    expect(dec.annotations).toEqual(state.annotations);
  });
  it('round-trips half-grid zones, half-cell measurements and routes in a share code', async () => {
    const state = registerSynthetic(makeState(12, 12));
    state.annotations = {
      items: [
        { kind: 'zone', id: 'h1', cells: [{ x: 5, y: 6 }, { x: 6, y: 6 }], grid: 'half', color: '#FF8A7A', tag: 'homes', num: 1, size: 'm' },
        { kind: 'measure', id: 'm1', points: [{ x: 1.5, y: 4 }, { x: 8, y: 4 }], color: '#FFB347' },
        { kind: 'route', id: 'r1', points: [{ x: 1.5, y: 1 }, { x: 4.5, y: 2.5 }], color: '#2FBF9B', dashed: true },
      ],
      visible: true,
      locked: false,
    };
    const dec = await decodeMapPayload(await encodeMapPayload(state, null, META));
    expect(dec.annotations).toEqual(state.annotations);
  });
  it('rejects a valid annotation record that does not match the content hash', async () => {
    const state = registerSynthetic(makeState(12, 12));
    state.annotations = annotations();
    const frame = await encodeMapPayload(state, null, META);
    const range = annotationBlobRange(frame);
    const plain = await inflate(frame.subarray(range.start, range.end), CompressionMethod.Deflate, { maxBytes: 4 * 1024 * 1024, maxRatio: 256 });
    const changed = new TextEncoder().encode(new TextDecoder().decode(plain).replace('"homes"', '"shops"'));
    const compressed = await deflate(changed, CompressionMethod.Deflate);
    const edited = new Uint8Array(frame.length - (range.end - range.start) + compressed.length);
    edited.set(frame.subarray(0, range.lengthOffset));
    edited[range.lengthOffset] = compressed.length & 0xff;
    edited[range.lengthOffset + 1] = compressed.length >>> 8;
    edited.set(compressed, range.start);
    edited.set(frame.subarray(range.end), range.start + compressed.length);
    await expect(decodeMapPayload(edited)).rejects.toMatchObject({ code: 'corrupt' });
  });
  it('continues to read annotation-free frame 3 payloads', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const frame3 = await asFrame3(await encodeMapPayload(state, null, META), state);
    const dec = await decodeMapPayload(frame3);
    expect(dec.annotations).toBeUndefined();
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });
  it('edited map round-trips exactly', async () => {
    const state = registerSynthetic(makeState(24, 24));
    for (let y = 3; y < 9; y++) for (let x = 3; x < 12; x++) state.cells[y]![x]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
    const bytes = await encodeMapPayload(state, null, META);
    const dec = await decodeMapPayload(bytes);
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
    expect(dec.provenance.title).toBeUndefined();
  });
  it('falls back to an unmasked model when a state contains data outside the template mask', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    let target: { x: number; y: number } | undefined;
    for (let y = 0; y < state.template.height && !target; y++) {
      for (let x = 0; x < state.template.width; x++) {
        if (state.template.zones[y]?.[x] !== CellZone.Grass) {
          target = { x, y };
          break;
        }
      }
    }
    state.cells[target!.y]![target!.x]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
    const bytes = await encodeMapPayload(state, null, META);
    expect(MODEL_VARIANTS[bytes[3]!]!.templateMask).toBeUndefined();
    const decoded = await decodeMapPayload(bytes);
    expect(canonicalBytes(decoded.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });
  it('tampered bytes throw corrupt (hash gate)', async () => {
    const state = registerSynthetic(makeState(16, 16));
    // Non-empty terrain ensures the edited byte falls within decoded range-coder data.
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) state.cells[y]![x]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
    const bytes = await encodeMapPayload(state, null, META);
    bytes[Math.floor(bytes.length * 0.9)]! ^= 0x40;
    await expect(decodeMapPayload(bytes)).rejects.toMatchObject({ code: expect.stringMatching(/corrupt|decode-failed/) });
  });
  it('a model shape this build does not have reads as future, not corrupt', async () => {
    // Unknown append-only model indexes require a newer reader.
    const state = registerSynthetic(makeState(8, 8));
    const bytes = await encodeMapPayload(state, null, META);
    bytes[3] = 250;
    await expect(decodeMapPayload(bytes)).rejects.toMatchObject({ code: 'future-version' });
  });
  it('future frame version throws future-version', async () => {
    const state = registerSynthetic(makeState(8, 8));
    const bytes = await encodeMapPayload(state, null, META);
    bytes[2] = 99;
    await expect(decodeMapPayload(bytes)).rejects.toMatchObject({ code: 'future-version' });
  });

  it('an ordinary generation recipe rides as the note', async () => {
    const state = registerSynthetic(makeState(24, 24));
    const recipe: GenerateConfig = defaultConfig('designed', { mode: 'earth', maxElevation: 6, seed: 11 });
    state.generation = recipe;
    const dec = await decodeMapPayload(await encodeMapPayload(state, null, META));
    expect(dec.generation?.seed).toBe(11);
  });

  it('a stencil recipe never rides because the map already carries its result', async () => {
    // Stencil source arrays are not compact JSON metadata; the canonical map contains the result.
    const state = registerSynthetic(makeState(64, 64));
    const W = 48, H = 48;
    for (let y = 8; y < 8 + H; y += 2) for (let x = 8; x < 8 + W; x += 3) {
      state.cells[y]![x]!.terrain = { type: TerrainType.Mountain, elevation: 1 + ((x + y) % 4) };
    }
    const recipe: GenerateConfig = defaultConfig('stencil', { maxElevation: 8, seed: 7, stencilPlan: {
        read: 'color',
        stencil: { width: W, height: H, coverage: new Uint8Array(W * H).fill(255), color: new Uint32Array(W * H).fill(0xe74c3c) },
        origin: { x: 8, y: 8 },
      } });
    state.generation = recipe;
    const bytes = await encodeMapPayload(state, null, META);
    expect(bytes.length).toBeLessThan(4096);
    const dec = await decodeMapPayload(bytes);
    expect(dec.generation).toBeUndefined();
    expect(canonicalBytes(dec.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('a recipe too large for a note is dropped whole, never truncated', async () => {
    const state = registerSynthetic(makeState(64, 64));
    const region = [] as { x: number; y: number }[];
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) region.push({ x, y });
    const recipe: GenerateConfig = defaultConfig('designed', { mode: 'earth', maxElevation: 6, seed: 3, region });
    state.generation = recipe;
    const dec = await decodeMapPayload(await encodeMapPayload(state, null, META));
    expect(dec.generation).toBeUndefined();
  });
});
