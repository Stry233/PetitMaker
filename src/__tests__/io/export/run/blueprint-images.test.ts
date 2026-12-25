/**
 * Blueprint share images: how a set shares out over images, and that each image's band carries
 * exactly its own blueprints back to the importer.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeBlueprints, type BlueprintRecord } from '../../../../io/blueprint';
import { importFromRaster } from '../../../../io/share';
import { encodeBlueprintPayload } from '../../../../io/share/codec/blueprint-payload';
import { splitForImages } from '../../../../io/export/layout/blueprint-split';
import { codeRowsOf } from '../../../../io/export/layout/compose';
import { blueprintImageCode, blueprintImageComposition, blueprintImageSplit } from '../../../../io/export/run/blueprint-image';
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

  it('holds the number asked on every image but the last, whatever the blueprints weigh', async () => {
    const records = Array.from({ length: 8 }, (_, i) => scattered(`dense-${i}`, 300, i + 1));
    for (let n = 1; n <= 6; n++) {
      const parts = await splitForImages(records, META, n);
      expect(parts.map((p) => p.records.length), `${n} to an image`).toEqual([...Array<number>(Math.floor(8 / n)).fill(n), ...(8 % n ? [8 % n] : [])]);
      expect(parts.flatMap((p) => p.records)).toEqual(records);
    }
  });
});

/** The bytes of code four tall cards were measured to carry no code for: the set the fix was made for. */
const TALL_BYTES = { least: 3_895, most: 4_014 } as const;
/** Four blueprints of `count` objects each, the first adapted. */
const tallSet = (count: number): BlueprintRecord[] =>
  [1, 2, 3, 4].map((i) => ({ ...scattered(`tall-${i}`, count, i), ...(i === 1 ? { origin: 'Mira' } : {}) }));
/** Deflate's output differs by zlib build (Chromium's zlib, which Node's own builds carry, writes 80
 *  bytes more for 256 objects than zlib 1.2.12), so the objects per blueprint are chosen nearest 256
 *  for the zlib this run compresses with. */
async function tallCount(): Promise<number> {
  for (let d = 0; d <= 32; d++) for (const count of d ? [256 - d, 256 + d] : [256]) {
    const bytes = (await encodeBlueprintPayload(tallSet(count), META)).payload.length;
    if (bytes >= TALL_BYTES.least && bytes <= TALL_BYTES.most) return count;
  }
  throw new Error('no number of objects near 256 puts four tall blueprints in the measured bytes');
}
let tallObjects = 0;
/** Four blueprints of about a kilobyte of code each, the first adapted: with both pictures their
 *  cards make the tallest page a set lays out, on which their code was measured to find no robust band. */
const tallFour = (): BlueprintRecord[] => tallSet(tallObjects);
const splitOf = (records: readonly BlueprintRecord[], choice: Partial<BlueprintImageOptions> = {}) =>
  blueprintImageSplit(records, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, ...choice }, META, DEFAULT_MAP);

describe('the numbers of blueprints an image may hold', () => {
  beforeAll(async () => { tallObjects = await tallCount(); });

  it('[FILE-48] offers no four to an image where four cards with both pictures stand too tall for a robust code, and shares three and one', async () => {
    const records = tallFour();
    const together = (await encodeBlueprintPayload(records, META)).payload.length;
    expect(together, 'the bytes this page was measured to carry no code for').toBeGreaterThanOrEqual(TALL_BYTES.least);
    expect(together).toBeLessThanOrEqual(TALL_BYTES.most);

    const options: BlueprintImageOptions = { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, previews: 'both', perImage: 4 };
    const split = await blueprintImageSplit(records, options, META, DEFAULT_MAP);
    expect(split.active).toEqual([1, 2, 3]);
    expect(split.perImage).toBe(3);
    expect(split.parts.map((part) => part.records.length)).toEqual([3, 1]);
    for (const [i, part] of split.parts.entries()) {
      const glyph = blueprintImageCode(part, blueprintImageComposition(part, options, DEFAULT_MAP, i, split.parts.length));
      expect(glyph?.survives, `image ${i + 1} of ${split.parts.length}`).toBe('robust');
      const picture = inComposition(glyph!);
      const read = await importFromRaster(picture.rgba, picture.width, picture.height);
      if (!read.ok || read.kind !== 'blueprints') throw new Error('the image did not read back as blueprints');
      expect(read.file.records.map((r) => r.id)).toEqual(part.records.map((r) => r.id));
    }
  });

  it('[FILE-48] offers four to an image with one picture, and shares the four on one image', async () => {
    for (const previews of ['2d', '3d'] as const) {
      const split = await splitOf(tallFour(), { previews, perImage: 4 });
      expect(split.active, previews).toEqual([1, 2, 3, 4]);
      expect(split.perImage).toBe(4);
      expect(split.parts.map((part) => part.records.length)).toEqual([4]);
    }
  });

  it('[BLUE-11] reads a chosen number that stops being offered as the largest one offered within it', async () => {
    const records = tallFour();
    expect((await splitOf(records, { perImage: 4 })).perImage).toBe(4);
    expect((await splitOf(records, { perImage: 4, previews: 'both' })).perImage).toBe(3);
    expect((await splitOf(records, { perImage: 2, previews: 'both' })).perImage).toBe(2);
    // The remembered six reads as the four shared, then as the three that both pictures leave.
    expect((await splitOf(records)).perImage).toBe(4);
    expect((await splitOf(records, { previews: 'both' })).perImage).toBe(3);
  });

  it('[BLUE-11] shares every number it offers as exactly that many on each full image, each image with a robust code', async () => {
    for (const [records, previews] of [[set(13), '2d'], [set(13), 'both'], [tallFour(), '2d'], [tallFour(), 'both']] as const) {
      const offered = (await splitOf(records, { previews })).active;
      expect(offered[0]).toBe(1);
      for (const n of offered) {
        const options = { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, previews, perImage: n };
        const { perImage, parts } = await blueprintImageSplit(records, options, META, DEFAULT_MAP);
        expect(perImage).toBe(n);
        expect(parts.slice(0, -1).every((part) => part.records.length === n), `${previews}, ${n} to an image`).toBe(true);
        expect(parts[parts.length - 1]!.records.length).toBeLessThanOrEqual(n);
        expect(parts.flatMap((part) => part.records.map((r) => r.id))).toEqual(records.map((r) => r.id));
        for (const [i, part] of parts.entries()) {
          expect(blueprintImageCode(part, blueprintImageComposition(part, options, DEFAULT_MAP, i, parts.length))?.survives).toBe('robust');
        }
      }
    }
  });

  it('[FILE-48] gives every image its code at whatever number is chosen, where each blueprint carries one alone', async () => {
    for (const previews of ['2d', 'both'] as const) for (let chosen = 1; chosen <= 6; chosen++) {
      const options = { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, previews, perImage: chosen };
      const { parts } = await blueprintImageSplit(tallFour(), options, META, DEFAULT_MAP);
      for (const [i, part] of parts.entries()) {
        expect(blueprintImageCode(part, blueprintImageComposition(part, options, DEFAULT_MAP, i, parts.length)), `${previews}, ${chosen} chosen`).not.toBeNull();
      }
    }
  });

  it('offers every number up to the blueprints shared for a Plain Image, which carries no code', async () => {
    expect((await splitOf(tallFour(), { preset: 'plain', previews: 'both' })).active).toEqual([1, 2, 3, 4]);
  });
});

/** The blueprints `image` of a set carries, read back from its band inside a picture. */
async function readBack(records: readonly BlueprintRecord[], options: BlueprintImageOptions) {
  const parts = (await blueprintImageSplit(records, options, META, DEFAULT_MAP)).parts;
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

  it('gives a blueprint past the ribbon a taller code on its own image, which reads back', async () => {
    const big = scattered('big', 6000, 7);
    const [part] = (await blueprintImageSplit([big], DEFAULT_BLUEPRINT_IMAGE_OPTIONS, META, DEFAULT_MAP)).parts;
    expect(part!.payload!.length, 'more than a ribbon holds at 3 px modules').toBeGreaterThan(7_136);
    const comp = blueprintImageComposition(part!, DEFAULT_BLUEPRINT_IMAGE_OPTIONS, DEFAULT_MAP, 0, 1);
    const glyph = blueprintImageCode(part!, comp)!;
    expect(glyph.profile.sparse, 'a sparse band').toBeGreaterThan(0);
    expect(glyph.survives).toBe('robust');
    // The image reserves exactly the rows the code stands on.
    expect(codeRowsOf(glyph)).toBe(glyph.plan.gridRows);
    expect(comp.codeBand!.w).toBe(glyph.width);
    expect(comp.codeBand!.h).toBeGreaterThanOrEqual(glyph.height);
    const picture = inComposition(glyph);
    const read = await importFromRaster(picture.rgba, picture.width, picture.height);
    if (!read.ok || read.kind !== 'blueprints') throw new Error('the image did not read back as blueprints');
    expect(read.file.records.map((r) => r.id)).toEqual(['big']);
  });

  it('carries no code as a Plain Image', async () => {
    const plain = { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, preset: 'plain' as const };
    const parts = (await blueprintImageSplit(set(7), plain, META, DEFAULT_MAP)).parts;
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
    const codes = await Promise.all(viewChoices.map(async (choice) => {
      const { parts } = await blueprintImageSplit(records, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, ...choice }, META, DEFAULT_MAP);
      return parts.map((p) => Array.from(p.payload ?? []));
    }));
    for (const code of codes) expect(code).toEqual(codes[0]);
  });

  it.each([1, 6])('puts the 3D picture in the top view\'s place without the 2D preview (%i per image)', async (n) => {
    const [part] = (await blueprintImageSplit(set(n), DEFAULT_BLUEPRINT_IMAGE_OPTIONS, META, DEFAULT_MAP)).parts;
    const layout = (choice: Partial<BlueprintImageOptions>) =>
      blueprintImageComposition(part!, { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, ...choice }, DEFAULT_MAP, 0, 1);
    const both = layout({ previews: 'both' }).cards[0]!;
    const lifted = layout({ previews: '3d' }).cards[0]!;
    expect(lifted.view).toBeUndefined();
    expect(lifted.lifted!.y).toBe(both.view!.y);
  });
});
