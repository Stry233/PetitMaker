/**
 * A blueprint set's share code: blueprints go into the band a map's code rides and come back as they
 * were, and a code of one kind is never read as the other. `fixtures/share/blueprint-set.json` was
 * written once, by the codec of its day, and is never regenerated.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import frozen from '../../fixtures/share/blueprint-set.json';
import { buildShareCode, encodeBlueprintPayload, importFromPayload, importFromRaster } from '../../../io/share';
import { encodeMapPayload } from '../../../io/share/codec/payload';
import { decodeBlueprintPayload } from '../../../io/share/codec/blueprint-payload';
import { encodeGlyph } from '../../../io/share/glyph/encode';
import { moduleBaseFor } from '../../../io/share/glyph/geometry';
import { SHARE_CATALOG_LIMIT, SHARE_CATALOG_ORDER } from '../../../io/share/codec/catalog-order';
import { inspectMapLink } from '../../../io/import/file';
import { bytesToBase64 } from '../../../core/base/bytes';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { BLUEPRINT_MAX_SIDE } from '../../../tools/blueprint';
import { TerrainType, type Rotation } from '../../../core/model/types';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog/catalog';
import { doorOf, objectRect } from '../../../state/objects/object-geometry';
import { corpusCases } from './corpus';
import { exportable } from '../../_support/exportable';
import { META } from './composed-png';

const SHARE_META = { appVersion: 'test', createdAt: '2026-12-07T00:00:00.000Z' };

const EXAMPLES_TEXT = readFileSync('src/config/blueprints/examples.json', 'utf8');
const examples = (() => {
  const file = decodeBlueprints(EXAMPLES_TEXT);
  if ('error' in file) throw new Error(file.error);
  return file.records;
})();

/** A blueprint a player made: a UUID id, an adapted one with no author, every cell and object field. */
const handMade: BlueprintRecord = {
  id: '9d3c1a7e-2b4f-4c8d-9e1a-6f0b2d4c8e7a',
  name: 'Corner pond',
  folder: 'Ponds',
  author: null,
  origin: 'Mira',
  savedAt: 1796601600987,
  appVersion: '',
  body: {
    w: 2,
    h: 2,
    cells: [
      { type: TerrainType.Mountain, rise: 3, corners: ['fan', 'square', 'tri-SE', 'empty'] }, null, { type: TerrainType.Water, rise: 0 },
      { type: TerrainType.Mountain, rise: 2, patchOnly: true, patchBase: 1 }, null, null,
      null, { type: TerrainType.Mountain, rise: 1 }, null,
    ],
    objects: [
      { catalogId: 'tree-ginkgo', x: 0, y: 0, rotation: 90, rise: 3 },
      { catalogId: 'path-garden-stone', x: 1.5, y: -1, rotation: 270, rise: 1, corners: ['square', 'fan', 'fan', 'tri-NW'] },
      { catalogId: 'bridge-teak', x: 1, y: 0.5, rotation: 180, rise: 0, spanLength: 3 },
    ],
  },
  thumbs: { flat: '', lifted: '' },
};

/** The records as a receiver holds them before it draws their pictures: the code's app version. */
const received = (records: readonly BlueprintRecord[], appVersion: string) =>
  records.map((r) => ({ ...r, appVersion, thumbs: { flat: '', lifted: '' } }));

/** The set's code as a Share Image's band at the Standard width carries it, read back from the pixels. */
async function throughBand(records: readonly BlueprintRecord[]) {
  const { payload } = await encodeBlueprintPayload(records, SHARE_META);
  const band = encodeGlyph(payload, moduleBaseFor(1600)!);
  if (!band) throw new Error(`${payload.length} bytes do not fit the band`);
  return importFromRaster(band.rgba, band.width, band.height);
}

describe('a blueprint set code', () => {
  it.each([
    ['one blueprint', [handMade]],
    ['six blueprints', [handMade, ...examples.slice(0, 5).map((r, i) => ({ ...r, folder: i % 2 ? 'Garden ideas' : null }))]],
  ])('brings %s back through the band as they were', async (_label, records) => {
    const result = await throughBand(records);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.kind).toBe('blueprints');
    if (result.kind !== 'blueprints') return;
    expect(result.file.records).toEqual(received(records, SHARE_META.appVersion));
    expect(result.unknownItems).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it('brings a blueprint of the largest frame back with the objects at its far edges where they stood', async () => {
    const side = BLUEPRINT_MAX_SIDE;
    const corners = [[0, 0], [side - 1, 0], [0, side - 1], [side - 1, side - 1]] as const;
    const largest: BlueprintRecord = {
      ...handMade,
      body: {
        w: side, h: side, cells: new Array<null>((side + 1) * (side + 1)).fill(null),
        objects: corners.map(([x, y]) => ({ catalogId: 'tree-ginkgo', x, y, rotation: 0 as Rotation, rise: 0 })),
      },
    };
    const result = await throughBand([largest]);
    expect(result.ok && result.kind === 'blueprints' && result.file.records).toEqual(received([largest], SHARE_META.appVersion));
  });

  it('brings the examples whose items record their footprints back where they stood', async () => {
    const raw = JSON.parse(EXAMPLES_TEXT) as { records: { body: { footprints?: unknown } }[] };
    const recording = examples.filter((_, i) => raw.records[i]!.body.footprints);
    expect(recording.length).toBeGreaterThan(0);
    const result = await throughBand(recording.slice(0, 6));
    expect(result.ok && result.kind === 'blueprints' && result.file.records).toEqual(received(recording.slice(0, 6), SHARE_META.appVersion));
  });

  it('opens a code written before a house\'s footprint changed with its door where it stood', async () => {
    const house = getCatalogItem('building-myhouse')!;
    const doorIn = (r: BlueprintRecord) => r.body.objects.map((o) =>
      doorOf(objectRect({ catalogId: o.catalogId, position: { x: o.x, y: o.y }, rotation: o.rotation as Rotation }), o.rotation));
    const record: BlueprintRecord = {
      ...handMade, body: { w: 12, h: 12, cells: new Array<null>(13 * 13).fill(null), objects: [{ catalogId: house.id, x: 4, y: 4, rotation: 90, rise: 0 }] },
    };
    const door = doorIn(record);
    const { payload } = await encodeBlueprintPayload([record], SHARE_META);
    __setCatalogItem({ ...house, width: house.width + 1, height: house.height + 2 });
    try {
      const result = await importFromPayload(payload);
      if (!result.ok || result.kind !== 'blueprints') throw new Error('not read as blueprints');
      expect(result.file.records[0]!.body.objects[0]).not.toMatchObject({ x: 4, y: 4 });
      expect(doorIn(result.file.records[0]!)).toEqual(door);
    } finally {
      __setCatalogItem(house);
    }
  });

  it('opens the frozen code as the blueprints it was written from, passing over and counting items newer than this build', async () => {
    const result = await importFromPayload(Uint8Array.from(Buffer.from(frozen.payload, 'base64')));
    if (!result.ok) throw new Error(result.error.code);
    expect(result.kind === 'blueprints' && result.file.records).toEqual(frozen.records);
    expect(result.kind === 'blueprints' && result.unknownItems).toBe(frozen.unknownItems);
  });

  it('passes over an object whose item lies past the share order and counts it', async () => {
    const later = [...SHARE_CATALOG_ORDER, ...Array.from({ length: SHARE_CATALOG_LIMIT - 1 - SHARE_CATALOG_ORDER.length }, (_, i) => `slot-${i}`), 'a-later-item'];
    const newer = { catalogId: 'a-later-item', x: 0, y: 1, rotation: 0, rise: 0 } as const;
    const record = { ...handMade, body: { ...handMade.body, objects: [newer, ...handMade.body.objects, newer] } };
    const { payload, omitted } = await encodeBlueprintPayload([record], SHARE_META, later);
    expect(omitted).toBe(0);
    const result = await importFromPayload(payload);
    expect(result.ok && result.kind === 'blueprints' && result.unknownItems).toBe(2);
    expect(result.ok && result.kind === 'blueprints' && result.file.records).toEqual(received([handMade], SHARE_META.appVersion));
  });

  it('leaves out and counts an object this build cannot name, so the rest still shares', async () => {
    const record = { ...handMade, body: { ...handMade.body, objects: [...handMade.body.objects, { catalogId: 'no-such-item', x: 0, y: 0, rotation: 0, rise: 0 } as const] } };
    const { payload, omitted } = await encodeBlueprintPayload([record], SHARE_META);
    expect(omitted).toBe(1);
    const result = await importFromPayload(payload);
    expect(result.ok && result.kind === 'blueprints' && result.file.records).toEqual(received([handMade], SHARE_META.appVersion));
  });
});

describe('the kinds of code', () => {
  it('writes every map frame below the blueprint range and a blueprint frame above every frame a released reader knows', async () => {
    for (const { state } of (await corpusCases()).slice(0, 6)) {
      const map = await encodeMapPayload(state, null, META);
      expect(map[2]).toBeLessThan(64);
    }
    const { payload } = await encodeBlueprintPayload([handMade], SHARE_META);
    // Released readers take map frames up to 8 and refuse a higher frame as newer.
    expect(payload[2]).toBeGreaterThanOrEqual(64);
  });

  it('still reads a map code as the map, never as blueprints', async () => {
    const { state } = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!;
    const code = await buildShareCode(exportable(state), null, META, 1600);
    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result.ok && result.kind).toBe('map');
  });

  it('refuses a map code in the blueprint reader and a blueprint code in the map link reader', async () => {
    const { state } = (await corpusCases()).find((c) => c.name === 'hand-edit-small')!;
    await expect(decodeBlueprintPayload(await encodeMapPayload(state, null, META))).rejects.toMatchObject({ code: 'decode-failed' });
    const { payload } = await encodeBlueprintPayload([handMade], SHARE_META);
    expect(await inspectMapLink(bytesToBase64(payload, { url: true }))).toEqual({ status: 'failed', code: 'malformed', source: 'link' });
  });

  it('refuses a blueprint frame newer than this build as newer, and a damaged one as damaged', async () => {
    const { payload } = await encodeBlueprintPayload([handMade], SHARE_META);
    const newer = payload.slice();
    newer[2] = 65;
    expect(await importFromPayload(newer)).toMatchObject({ ok: false, error: { code: 'future-version' } });
    const damaged = payload.slice();
    damaged[12] = damaged[12]! ^ 0xff;
    expect(await importFromPayload(damaged)).toMatchObject({ ok: false, error: { code: 'corrupt' } });
  });
});
