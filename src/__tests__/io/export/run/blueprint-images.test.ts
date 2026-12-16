/**
 * Blueprint share images: how a set shares out over images, and that each image's band carries
 * exactly its own blueprints back to the importer.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeBlueprints, type BlueprintRecord } from '../../../../io/blueprint';
import { importFromRaster } from '../../../../io/share';
import { encodeBlueprintPayload } from '../../../../io/share/codec/blueprint-payload';
import { choosePlan } from '../../../../io/share/glyph/profiles';
import { BLUEPRINTS_PER_IMAGE, splitForImages } from '../../../../io/export/layout/blueprint-split';
import { blueprintImageCode, blueprintImageComposition, blueprintImageParts } from '../../../../io/export/run/blueprint-image';
import { DEFAULT_BLUEPRINT_IMAGE_OPTIONS, type BlueprintImageOptions } from '../../../../io/export/types';
import { DEFAULT_MAP } from '../../../../config/maps';
import { ROTATIONS } from '../../../../core/model/types';
import { inComposition } from '../../share/composed-png';

const META = { appVersion: 'test', createdAt: '2026-12-07T00:00:00.000Z' };

const examples = (() => {
  const file = decodeBlueprints(readFileSync('src/config/blueprints/examples.json', 'utf8'));
  if ('error' in file) throw new Error(file.error);
  return file.records;
})();

/** `n` example blueprints in a fixed order, cycling through the examples, each with its own id. */
const set = (n: number): BlueprintRecord[] => Array.from({ length: n }, (_, i) => ({ ...examples[i % examples.length]!, id: `example-${i}` }));

/** A blueprint as irregular as a hand-made one can be: `count` objects of the examples' items at
 *  scattered cells, turns and rises, from a fixed seed. */
function scattered(id: string, count: number, seed: number): BlueprintRecord {
  const ids = [...new Set(examples.flatMap((r) => r.body.objects.map((o) => o.catalogId)))];
  let s = seed;
  const next = (n: number) => { s = (s * 1103515245 + 12345) % 2 ** 31; return Math.floor((s / 2 ** 31) * n); };
  const base = examples[0]!;
  return {
    ...base, id, name: id,
    body: {
      w: 32, h: 32, cells: new Array<null>(33 * 33).fill(null),
      objects: Array.from({ length: count }, () => ({
        catalogId: ids[next(ids.length)]!, x: next(32), y: next(32), rotation: ROTATIONS[next(4)]!, rise: next(4),
      })),
    },
  };
}

const sizes = async (records: readonly BlueprintRecord[]) => (await splitForImages(records, META)).map((p) => p.records.length);

describe('sharing a set out over images', () => {
  it.each([[1, [1]], [6, [6]], [7, [6, 1]], [13, [6, 6, 1]]])('puts %i example blueprints six to an image', async (n, expected) => {
    expect(await sizes(set(n))).toEqual(expected);
  });

  it('keeps the order it was given', async () => {
    const records = set(13);
    const parts = await splitForImages(records, META);
    expect(parts.flatMap((p) => p.records.map((r) => r.id))).toEqual(records.map((r) => r.id));
  });

  it('closes an image early where one more blueprint would need a band denser than a map\'s', async () => {
    const records = Array.from({ length: 8 }, (_, i) => scattered(`dense-${i}`, 300, i + 1));
    const one = await encodeBlueprintPayload(records.slice(0, 1), META);
    // Each alone fits the map's density with room, but six together do not.
    expect(choosePlan(one.payload.length)!.profile.div).toBeLessThanOrEqual(3);
    expect(choosePlan((await encodeBlueprintPayload(records.slice(0, 6), META)).payload.length)?.profile.div ?? 99).toBeGreaterThan(3);
    const parts = await splitForImages(records, META);
    expect(parts.flatMap((p) => p.records)).toEqual(records);
    let at = 0;
    for (const part of parts) {
      expect(part.records.length).toBeLessThan(BLUEPRINTS_PER_IMAGE);
      expect(choosePlan(part.payload!.length)!.profile.div).toBeLessThanOrEqual(3);
      at += part.records.length;
      if (at < records.length) {
        const more = await encodeBlueprintPayload([...part.records, records[at]!], META);
        expect(choosePlan(more.payload.length)?.profile.div ?? 99).toBeGreaterThan(3);
      }
    }
  });

  it('puts a blueprint too large for the shared density on an image of its own, still with a code', async () => {
    const big = scattered('big', 1800, 7);
    expect(choosePlan((await encodeBlueprintPayload([big], META)).payload.length)!.profile.div).toBeGreaterThan(3);
    const parts = await splitForImages([examples[0]!, big, examples[1]!], META);
    expect(parts.map((p) => p.records.map((r) => r.id))).toEqual([[examples[0]!.id], ['big'], [examples[1]!.id]]);
    expect(parts[1]!.payload).not.toBeNull();
  });
});

/** The blueprints `image` of a set carries, read back from its band inside a picture. */
async function readBack(records: readonly BlueprintRecord[], options: BlueprintImageOptions) {
  const parts = await blueprintImageParts(records, options, META);
  return Promise.all(parts.map(async (part, i) => {
    const glyph = blueprintImageCode(part, blueprintImageComposition(part, options, DEFAULT_MAP, i, parts.length));
    if (!glyph) return { part, read: null };
    const picture = inComposition(glyph);
    return { part, read: await importFromRaster(picture.rgba, picture.width, picture.height) };
  }));
}

describe('a blueprint share image', () => {
  it('carries back exactly its own blueprints, for every image of a split set', async () => {
    const records = set(13);
    const images = await readBack(records, DEFAULT_BLUEPRINT_IMAGE_OPTIONS);
    expect(images).toHaveLength(3);
    for (const { part, read } of images) {
      if (!read?.ok || read.kind !== 'blueprints') throw new Error('the image did not read back as blueprints');
      expect(read.file.records).toEqual(part.records.map((r) => ({ ...r, appVersion: META.appVersion, thumbs: { flat: '', lifted: '' } })));
    }
    expect(images.flatMap(({ read }) => (read?.ok && read.kind === 'blueprints' ? read.file.records.map((r) => r.id) : []))).toEqual(records.map((r) => r.id));
  });

  it('puts at most the chosen number on each image, each image carrying back its own blueprints', async () => {
    const records = set(5);
    const images = await readBack(records, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, perImage: 2 });
    expect(images.map(({ part }) => part.records.length)).toEqual([2, 2, 1]);
    const read = images.map(({ read }) => (read?.ok && read.kind === 'blueprints' ? read.file.records.map((r) => r.id) : null));
    expect(read).toEqual([records.slice(0, 2), records.slice(2, 4), records.slice(4)].map((part) => part.map((r) => r.id)));
  });

  it('carries every author as Anonymous where the image shows them so', async () => {
    const records = set(2).map((r) => ({ ...r, author: 'Mira' }));
    const [image] = await readBack(records, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, anonymous: true });
    expect(image!.read?.ok && image!.read.kind === 'blueprints' && image!.read.file.records.map((r) => r.author)).toEqual([null, null]);
  });

  it('carries no code as a Plain Image', async () => {
    const plain = { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, preset: 'plain' as const };
    const parts = await blueprintImageParts(set(7), plain, META);
    for (const [i, part] of parts.entries()) {
      const comp = blueprintImageComposition(part, plain, DEFAULT_MAP, i, parts.length);
      expect(comp.codeBand).toBeUndefined();
      expect(blueprintImageCode(part, comp)).toBeNull();
    }
  });
});

describe('the pictures a card shows', () => {
  const viewChoices: Partial<BlueprintImageOptions>[] = [
    {}, { previews: '3d' }, { previews: 'both' }, { previews: 'both', ruler: true }, { previews: '3d', ruler: true },
  ];

  it('carries the same code whichever pictures and ruler the cards show', async () => {
    const records = set(7);
    const codes = await Promise.all(viewChoices.map(async (choice) =>
      (await blueprintImageParts(records, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, ...choice }, META)).map((p) => Array.from(p.payload ?? []))));
    for (const code of codes) expect(code).toEqual(codes[0]);
  });

  it.each([1, 6])('puts the 3D picture in the top view\'s place without the 2D preview (%i per image)', async (n) => {
    const [part] = await blueprintImageParts(set(n), DEFAULT_BLUEPRINT_IMAGE_OPTIONS, META);
    const layout = (choice: Partial<BlueprintImageOptions>) =>
      blueprintImageComposition(part!, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, ...choice }, DEFAULT_MAP, 0, 1);
    const both = layout({ previews: 'both' }).cards[0]!;
    const lifted = layout({ previews: '3d' }).cards[0]!;
    expect(lifted.view).toBeUndefined();
    expect(lifted.lifted!.y).toBe(both.view!.y);
  });
});
