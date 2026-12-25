/** Frame 10, the frame a map is written in: it carries exactly what frames 4 to 9 carry, in fewer
 *  bytes, and a damaged one is refused. */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeMapPayload, encodeMapPayload, __setMixFrame } from '../../../../io/share/codec/payload';
import { MixIo, MixRefusal } from '../../../../io/share/codec/mix-coder';
import { codeMap } from '../../../../io/share/codec/map-mix-coder';
import { codeMixHead, MIX_FRAME_SITES, type MixHead } from '../../../../io/share/codec/mix-frame';
import { getMapTemplate } from '../../../../config/maps';
import { canonicalBytes, canonicalize } from '../../../../io/save/canonical';
import { ImportError } from '../../../../io/save/admission/import-error';
import { readMapSave } from '../../../../io/import/file';
import { makeRng } from '../../../../core/base/rng';
import { defaultConfig, type GenerateConfig } from '../../../../tools/generation/recipe';
import type { GridState } from '../../../../core/model/types';
import { buildShareCode, importFromRaster } from '../../../../io/share';
import { decodePng, encodePng } from '../../../_support/png-raster';
import { exportable } from '../../../_support/exportable';
import { corpusCases } from '../corpus';
import { inComposition } from '../composed-png';

const META = { appVersion: '2.5.900', saveVersion: 3, createdAt: '2026-12-21T12:00:00.000Z' };
const RELEASED = join(__dirname, '..', '..', '..', 'fixtures', 'compat', '2.5.860');

/** A released export read as an import reads it: maps with half positions, changed footprints,
 *  annotations with zones, notes, and custom planets with and without cut corners. */
function released(file: string): GridState {
  return readMapSave(gunzipSync(readFileSync(join(RELEASED, file))).toString('utf8')).loaded.state;
}

const FILES = [
  'annotations-locks.json-full.json.gz', 'everything.json-min.json.gz', 'custom-drawn-designed.json-min.json.gz',
  'custom-drawn-manual.json-min.json.gz', 'manual-terrain-cuts.json-min.json.gz', 'manual-objects.json-min.json.gz',
  'tafa-original.json-min.json.gz', 'hexia-empty.json-min.json.gz',
];
const cases: (readonly [string, GridState])[] = [
  ...(await corpusCases()).map((c) => [c.name, c.state] as const),
  ...FILES.map((file) => [file, released(file)] as const),
];

/** The payload of `state` in the frame written before frame 10, and in frame 10. */
async function both(state: GridState): Promise<{ today: Uint8Array; mixed: Uint8Array }> {
  __setMixFrame(false);
  const today = await encodeMapPayload(state, null, META).finally(() => __setMixFrame(true));
  const mixed = await encodeMapPayload(state, null, META);
  return { today, mixed };
}

afterEach(() => __setMixFrame(true));

describe('payload frame 10', () => {
  it.each(cases)('%s reads back from frame 10 as from the frame written before it, in fewer bytes', async (_name, state) => {
    const { today, mixed } = await both(state);
    expect(today[2]).toBeLessThan(10);
    expect(mixed[2]).toBe(10);
    expect(mixed.length).toBeLessThan(today.length);
    const want = await decodeMapPayload(today);
    const got = await decodeMapPayload(mixed);
    expect(canonicalBytes(got.canonical)).toEqual(canonicalBytes(canonicalize(state)));
    expect(got).toEqual(want);
  });

  it('carries a generation recipe and a region as the earlier frame does', async () => {
    const state = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!.state;
    const recipe: GenerateConfig = { ...defaultConfig('maze', { seed: 77, corridorWidth: 2 }), region: [{ x: 3, y: 4 }, { x: 4, y: 4 }] };
    state.generation = recipe;
    state.notes = { title: '花果山-v1', description: '鱼松和蛮蛮的花果山' };
    const { today, mixed } = await both(state);
    expect(await decodeMapPayload(mixed)).toEqual(await decodeMapPayload(today));
  });

  it('travels in a share picture and imports as the same map', async () => {
    const state = (await corpusCases()).find((c) => c.name === 'generated-hexia')!.state;
    const code = await buildShareCode(exportable(state), null, META, 1600);
    const comp = inComposition(code!);
    const decoded = await decodePng(await encodePng({ width: comp.width, height: comp.height, data: comp.rgba }));
    const result = await importFromRaster(decoded.data, decoded.width, decoded.height);
    expect(result).toMatchObject({ ok: true, kind: 'map', warnings: [] });
    if (!result.ok || result.kind !== 'map') return;
    expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('writes the same bytes for the same map', async () => {
    const state = (await corpusCases()).find((c) => c.name === 'generated-64')!.state;
    expect(await encodeMapPayload(state, null, META)).toEqual(await encodeMapPayload(structuredClone(state), null, META));
  });

  it('refuses every strict prefix of a frame with a typed error', async () => {
    const state = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!.state;
    state.notes = { title: 'Ridge', description: 'A small garden.' };
    const { mixed } = await both(state);
    for (let length = 0; length < mixed.length; length++) {
      const outcome = await decodeMapPayload(mixed.slice(0, length)).then(() => null, (e: unknown) => e);
      expect(outcome, `prefix of ${length} bytes`).toBeInstanceOf(ImportError);
    }
  });

  it('refuses a damaged frame with a typed error', async () => {
    const state = (await corpusCases()).find((c) => c.name === 'generated-then-edited')!.state;
    const { mixed } = await both(state);
    const rng = makeRng(20261221);
    const damaged: Uint8Array[] = [mixed.slice(0, 3), mixed.slice(0, 40), mixed.slice(0, mixed.length - 1)];
    for (let k = 0; k < 60; k++) {
      const copy = mixed.slice();
      copy[3 + rng.int(copy.length - 3)]! ^= 1 << rng.int(8);
      damaged.push(copy);
    }
    for (const bytes of damaged) {
      const outcome = await decodeMapPayload(bytes).then(() => null, (e: unknown) => e);
      expect(outcome).toBeInstanceOf(ImportError);
    }
  });
});

describe('a hostile frame 10', () => {
  /** A frame the writer's own calls write for `head` over an empty Hexia, without the bounds `encodeMapPayload` holds itself to. */
  function written(over: Partial<MixHead>): Uint8Array {
    const template = getMapTemplate('hexia');
    const io = new MixIo(MIX_FRAME_SITES);
    codeMixHead(io, {
      half: false, mask: 0, canonicalVersion: 3, templateId: 'hexia', templateHash: 1, catalogHash: 2, aiUsed: false, proceduralUsed: false, saveVersion: 3,
      appVersion: '2.5.900', contentHash: new Uint8Array(8), recipe: new Uint8Array(0), annotations: new Uint8Array(0), templateRecord: new Uint8Array(0),
      planetCells: new Uint8Array(0), footprints: new Uint8Array(0), zoneCells: new Uint8Array(0), ...over,
    });
    codeMap(io, template, null, { half: false }, { cells: new Array<null>(template.width * template.height).fill(null), objects: [] });
    return io.finish();
  }

  it('is refused at a length its stream cannot stand for, before the text is walked', async () => {
    // 200 KB of one byte costs the stream almost nothing: the head claims far more than its stream allows.
    const stream = written({ annotations: new Uint8Array(200 * 1024).fill(32) });
    expect(stream.length).toBeLessThan(2000);
    const reader = new MixIo(MIX_FRAME_SITES, stream);
    expect(() => codeMixHead(reader)).toThrow(MixRefusal);
    // The work done is the taught samples and the fields before the length: walking the text would be 1.6 million decisions.
    expect(reader.decisions).toBeLessThan(40_000);
    await expect(decodeMapPayload(Uint8Array.from([0x50, 0x32, 10, ...stream]))).rejects.toBeInstanceOf(ImportError);
  });

  it('is never written with a field past its own bound', () => {
    expect(() => written({ appVersion: 'v'.repeat(300) })).toThrow(MixRefusal);
    expect(() => written({ recipe: new Uint8Array(3000).fill(123) })).toThrow(MixRefusal);
    expect(() => written({ footprints: new Uint8Array(70_000) })).toThrow(MixRefusal);
  });

  it('stops a reader at its work limit', () => {
    const writer = new MixIo(1);
    for (let i = 0; i < 5000; i++) writer.under(i & 3).bit(i % 7 === 0 ? 1 : 0, 0);
    const reader = new MixIo(1, writer.finish());
    reader.limit = 1000;
    expect(() => { for (let i = 0; i < 5000; i++) reader.under(i & 3).bit(0, 0); }).toThrow(MixRefusal);
    expect(reader.decisions).toBe(1001);
  });

  it('never opens as other content when any one bit is flipped', async () => {
    const state = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!.state;
    state.notes = { title: 'Ridge', description: 'A small garden.' };
    const frame = await encodeMapPayload(state, null, META);
    const reference = JSON.stringify(await decodeMapPayload(frame));
    for (let bit = 24; bit < frame.length * 8; bit++) {
      const damaged = frame.slice();
      damaged[bit >> 3]! ^= 1 << (bit & 7);
      const outcome = await decodeMapPayload(damaged).then((d) => JSON.stringify(d), (e: unknown) => e);
      if (typeof outcome === 'string') expect(outcome, `bit ${bit}`).toBe(reference);
      else expect(outcome, `bit ${bit}`).toBeInstanceOf(ImportError);
    }
  });
});

describe('a map frame 10 refuses', () => {
  it('is written in the earlier frame and reads back', async () => {
    // Routes of 200 points each: more annotation text than frame 10 takes in one field.
    const state = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!.state;
    const points = Array.from({ length: 200 }, (_, i) => ({ x: 2 + (i % 20), y: 2 + Math.floor(i / 20) }));
    state.annotations = {
      items: Array.from({ length: 150 }, (_, i) => ({ kind: 'route' as const, id: `r${i}`, points, color: '#2FBF9B', dashed: true })),
      visible: true, locked: false,
    };
    const payload = await encodeMapPayload(state, null, META);
    expect(payload[2]).toBeLessThan(10);
    const decoded = await decodeMapPayload(payload);
    expect(decoded.annotations?.items).toHaveLength(150);
    expect(canonicalBytes(decoded.canonical)).toEqual(canonicalBytes(canonicalize(state)));
  });
});
