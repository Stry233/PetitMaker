import { describe, expect, it } from 'vitest';
import {
  admitBlueprintRecord, EXAMPLES_FOLDER, BLUEPRINT_FILE_MAX_RECORDS, BLUEPRINT_NAME_MAX, decodeBlueprints, storedBlueprintRecord, encodeBlueprints,
  measureBlueprintFile, WHOLE_BLUEPRINT_FILE, writeBlueprintFile, type BlueprintRecord,
} from '../../../io/blueprint';
import { APP_VERSION } from '../../../platform/build/build-info';
import { catalogHash } from '../../../io/save/records/catalog-signature';
import { carrying, serializeWithSections } from '../../../io/save/sections';
import { exportable } from '../../_support/exportable';
import { makeState } from '../../_support/map-state';
import { BLUEPRINT_FOLDER_LABEL_MAX } from '../../../io/blueprint/format';
import { admitBlueprintBody } from '../../../io/blueprint/codec';
import { CORNER_TRIMS, TerrainType } from '../../../core/model/types';
import { encodePlanetTerrain } from '../../../core/model/terrain-text';
import { saveCellsAndObjects } from '../../../io/save/json-codec';
import { SHOP_CURRENCIES } from '../../../config/catalog/shop-currencies';
import { soldItem, unpricedItem } from '../../_support/shop-items';

const THUMB = 'data:image/png;base64,AAAA';
const FRAMING = {
  template: 'meadow', at: { x: 12, y: 30 },
  flat: { x: 10, y: 28.5, width: 8, height: 4.7, turn: -0.4 }, lifted: { az: 140, el: 30, dist: 0.2, tx: 1, tz: -2 },
};
function record(id: string, over: Partial<BlueprintRecord> = {}): BlueprintRecord {
  const cells = Array.from({ length: 9 }, (_, i) => (i === 4 ? { type: TerrainType.Water, rise: 0 } : i === 5 ? { type: TerrainType.Mountain, rise: 2, corners: ['fan', 'square', 'square', 'empty'] as never } : null));
  return {
    id, name: `Plot ${id}`, folder: 'Farm', author: 'Ann', origin: null, savedAt: 1700000000000, appVersion: '2.0.0',
    body: { w: 2, h: 2, cells, objects: [{ catalogId: 'house', x: 0.5, y: 1, rotation: 90, rise: 1 }] },
    thumbs: { flat: THUMB, lifted: THUMB }, ...over,
  };
}
const ok = (text: string) => {
  const r = decodeBlueprints(text);
  if ('error' in r) throw new Error(r.error);
  return r;
};

describe('blueprint files', () => {
  it('[FILE-41] says what each blueprint costs at the shops, per currency, and reads a file the same with or without it', () => {
    const [main, second] = SHOP_CURRENCIES;
    const [priced, other, road, unpriced] = [soldItem(main.id), soldItem(second.id), soldItem(main.id, true), unpricedItem()];
    const at = (catalogId: string, x: number) => ({ catalogId, x, y: 0, rotation: 0 as const, rise: 0 });
    const objects = [at(priced.id, 0), at(priced.id, 1), at(unpriced.id, 2), at(road.id, 3), at(road.id, 4), at(road.id, 5), at(other.id, 6)];
    const body = { w: 8, h: 1, cells: Array.from({ length: 18 }, () => null), objects };
    const file = encodeBlueprints([record('a', { body }), record('b', { body: { ...body, objects: [] } })]);
    const written = JSON.parse(file).records as { cost: unknown }[];
    expect(written[0]!.cost).toEqual({
      totals: [
        { amount: 2 * priced.shopPrice!.amount + road.shopPrice!.amount, currency: main.name },
        { amount: other.shopPrice!.amount, currency: second.name },
      ],
      unpriced: 1,
    });
    expect(written[1]!.cost).toEqual({ totals: [], unpriced: 0 });
    const bare = JSON.stringify({ ...JSON.parse(file), records: written.map(({ cost: _cost, ...r }) => r) });
    expect(ok(file).records).toEqual(ok(bare).records);
  });

  it('[BLUE-11] round-trips one and many records, their framing in place of their pictures', () => {
    const unpictured = (r: BlueprintRecord): BlueprintRecord => ({ ...r, thumbs: { flat: '', lifted: '' } });
    const one = [record('a', { framing: FRAMING })];
    expect(ok(encodeBlueprints(one)).records).toEqual(one.map(unpictured));
    const many = [record('a'), record('b', { author: null, origin: 'Bo', folder: 'Barn' }), record('c', { folder: null, framing: FRAMING })];
    expect(ok(encodeBlueprints(many)).records).toEqual(many.map(unpictured));
    expect(encodeBlueprints(many)).not.toMatch(/data:image/);
  });

  it('[BLUE-11] writes a file with its size in bytes, compact or pretty, whatever script its texts are in, and none past what a reader admits', () => {
    const records = [record('a', { name: '海边小屋 🏡', author: 'Zoë', folder: 'ที่จอดเรือ', origin: '아라' }), record('b', { framing: FRAMING })];
    for (const pretty of [false, true]) {
      const file = writeBlueprintFile(records, { ...WHOLE_BLUEPRINT_FILE, pretty });
      if ('refused' in file) throw new Error(file.refused);
      expect(ok(file.text).records).toEqual(ok(encodeBlueprints(records, { ...WHOLE_BLUEPRINT_FILE, pretty })).records);
      expect(file.bytes).toBe(new Blob([file.text]).size);
      expect(measureBlueprintFile(records).bytes({ ...WHOLE_BLUEPRINT_FILE, pretty })).toBe(file.bytes);
      expect(file.bytes).toBeGreaterThan(file.text.length);
    }
    const most = Array.from({ length: BLUEPRINT_FILE_MAX_RECORDS }, (_, i) => record(`r${i}`));
    const fits = writeBlueprintFile(most);
    expect('refused' in fits ? fits.refused : ok(fits.text).records.length).toBe(BLUEPRINT_FILE_MAX_RECORDS);
    expect(writeBlueprintFile([...most, record('one-more')])).toEqual({ refused: 'too-many' });
  });

  interface HandedOut { records: { name: string }[]; manifest: Record<string, unknown> }
  /** The file the app hands out for `records`, parsed. */
  function handedOut(records: readonly BlueprintRecord[], pretty = false): { text: string; json: HandedOut } {
    const file = writeBlueprintFile(records, { ...WHOLE_BLUEPRINT_FILE, pretty });
    if ('refused' in file) throw new Error(file.refused);
    return { text: file.text, json: JSON.parse(file.text) };
  }

  it('[FILE-06] ends a file it hands out with the manifest a map file ends with: the exporting app, the time and an integrity code', () => {
    const { text, json } = handedOut([record('a', { appVersion: '2.1.1178' }), record('b')]);
    expect(Object.keys(json)).toEqual(['format', 'version', 'records', 'manifest']);
    expect(Object.keys(json.manifest)).toEqual(['appVersion', 'catalogHash', 'exportedAt', 'integrity']);
    // The exporter's version, whatever version saved each blueprint.
    expect(json.manifest).toMatchObject({ appVersion: APP_VERSION, catalogHash: catalogHash() });
    expect(new Date(json.manifest.exportedAt as string).toISOString()).toBe(json.manifest.exportedAt);
    expect(json.manifest.integrity).toMatch(/^[0-9a-f]{8}$/);
    expect(ok(text).integrity).toBe('ok');

    // Every field of a map file's manifest that a blueprint file states carries the same name and kind of value.
    const map = JSON.parse(serializeWithSections(exportable(makeState(8, 8)), { carry: carrying(), pretty: false })) as { manifest: Record<string, unknown> };
    for (const field of Object.keys(json.manifest)) expect(typeof json.manifest[field], field).toBe(typeof map.manifest[field]);
    expect(Object.keys(map.manifest).at(-1)).toBe('integrity');
  });

  it('[FILE-06] tells a file edited after export from one laid out again, and opens both', () => {
    const records = [record('a'), record('b', { framing: FRAMING })];
    const { text, json } = handedOut(records);
    // Pretty-printing a file by hand changes no content.
    expect(ok(JSON.stringify(json, null, 4)).integrity).toBe('ok');
    expect(ok(handedOut(records, true).text).integrity).toBe('ok');

    const renamed = structuredClone(json);
    renamed.records[0]!.name = 'Renamed by hand';
    const read = ok(JSON.stringify(renamed));
    expect(read.integrity).toBe('modified');
    expect(read.records.map((r) => r.name)).toEqual(['Renamed by hand', 'Plot b']);
    expect(ok(text.replace('"Plot b"', '"Plot c"')).integrity).toBe('modified');
    expect(ok(JSON.stringify({ ...json, records: json.records.slice(0, 1) })).integrity).toBe('modified');
    expect(ok(JSON.stringify({ ...json, manifest: { ...json.manifest, appVersion: '9.9.9' } })).integrity).toBe('modified');
  });

  it('[FILE-06] opens a file without a manifest, or with one of any shape, to the same blueprints', () => {
    const records = [record('a'), record('b', { framing: FRAMING })];
    const { json } = handedOut(records);
    const { manifest, ...bare } = json;
    const whole = ok(JSON.stringify(json)).records;
    expect(ok(JSON.stringify(bare))).toMatchObject({ integrity: 'absent', records: whole });
    expect(ok(encodeBlueprints(records))).toMatchObject({ integrity: 'absent', records: whole });

    const { integrity: _code, ...unsigned } = manifest;
    const shapes: [unknown, 'absent' | 'modified'][] = [
      [unsigned, 'absent'], [null, 'absent'], ['a manifest', 'absent'], [7, 'absent'], [true, 'absent'], [[], 'absent'], [[manifest], 'absent'], [{}, 'absent'],
      [{ ...manifest, integrity: 7 }, 'absent'], [{ ...manifest, integrity: null }, 'absent'], [{ ...manifest, integrity: { code: 'x' } }, 'absent'],
      [{ ...manifest, integrity: '' }, 'modified'], [{ ...manifest, integrity: 'not a code' }, 'modified'], [{ ...manifest, integrity: '00000000' }, 'modified'],
      [{ ...manifest, integrity: String(manifest.integrity).toUpperCase() + ' ' }, 'modified'], [{ integrity: manifest.integrity }, 'modified'],
      [{ ...manifest, exportedAt: 'yesterday' }, 'modified'], [{ ...manifest, more: { nested: [1, 2] } }, 'modified'],
    ];
    for (const [shape, integrity] of shapes) {
      expect(ok(JSON.stringify({ ...bare, manifest: shape })), JSON.stringify(shape)).toMatchObject({ integrity, records: whole });
    }
    // Fields no reader knows, at the top and in a record, keep the file opening.
    const extended = { ...bare, generator: 'a script', records: bare.records.map((r) => ({ ...r, note: 'made by hand' })) };
    expect(ok(JSON.stringify(extended))).toMatchObject({ integrity: 'absent', records: whole });
  });

  it('[FILE-06] a reader that knows no manifest reads the same blueprints: the records hold nothing of it', () => {
    const records = [record('a'), record('b', { framing: FRAMING })];
    const { json } = handedOut(records);
    const { manifest: _manifest, ...asBefore } = json;
    // What every version 2 reader takes from a file: `format`, `version` and `records`.
    expect(asBefore).toEqual(JSON.parse(encodeBlueprints(records)));
  });

  it('[BLUE-10] keeps the library\'s stored record as it was, whatever a file writes', () => {
    const r = record('a', { framing: FRAMING });
    // The stored shape: a time in milliseconds, cells and corners as lists, the framing's planet as `template`.
    expect(JSON.parse(JSON.stringify(storedBlueprintRecord(r)))).toEqual(JSON.parse(JSON.stringify(r)));
  });

  /** The first record of `records` as a file writes it. */
  const writtenRecord = (records: readonly BlueprintRecord[]) => handedOut(records).json.records[0] as unknown as {
    savedAt: unknown; body: { cells: unknown; objects: Record<string, unknown>[] }; framing?: Record<string, unknown>;
  };

  it('[FILE-42] writes a blueprint as a map file writes a map: its time as text, its cells and corners as map cells, its planet as templateId', () => {
    const cornered = { catalogId: 'house', x: 1, y: 0, rotation: 0 as const, rise: 0, spanLength: 2, corners: ['fan', 'square', 'square', 'empty'] as never };
    const base = record('a');
    const r = record('a', { framing: FRAMING, body: { ...base.body, objects: [...base.body.objects, cornered] } });
    const written = writtenRecord([r]);
    expect(written.savedAt).toBe(new Date(r.savedAt).toISOString());
    // A map holding the same terrain at those heights writes the same cell text.
    const asTerrain = r.body.cells.map((c) => (c ? { type: c.type, elevation: c.rise, ...(c.corners ? { corners: c.corners } : {}) } : null));
    expect(written.body.cells).toBe(encodePlanetTerrain(asTerrain));
    // An object is a map's record of it without the placement's id, its height a rise.
    const onMap = makeState(8, 8);
    onMap.objects.set('o', { id: 'o', catalogId: 'house', position: { x: 1, y: 0 }, rotation: 0, elevation: 0, spanLength: 2, corners: cornered.corners });
    const { id: _id, elevation, ...mapRecord } = saveCellsAndObjects(onMap).objects[0]!;
    expect(written.body.objects[1]).toEqual({ ...mapRecord, rise: elevation });
    expect(Object.keys(written.body.objects[1]!)).toEqual(['catalogId', 'x', 'y', 'rotation', 'rise', 'spanLength', 'corners']);
    expect(written.framing).toMatchObject({ templateId: FRAMING.template });
    expect(written.framing).not.toHaveProperty('template');
    expect(ok(handedOut([r]).text).records).toEqual([{ ...r, thumbs: { flat: '', lifted: '' } }]);
  });

  it('[FILE-42] keeps every kind of cell and cut corner a body holds through its file', () => {
    const trims = CORNER_TRIMS.flatMap((trim, i) => [0, 1, 2, 3].map((slot) => Object.assign(['square', 'square', 'square', 'square'], { [slot]: trim, [(slot + i) % 4]: trim }) as never));
    const kinds = [
      ...trims.filter((c: string[]) => c.some((t) => t !== 'square')).map((corners) => ({ type: TerrainType.Mountain, rise: 3, corners })),
      { type: TerrainType.Water, rise: 0 }, { type: TerrainType.Water, rise: 2 }, { type: TerrainType.Mountain, rise: 9 },
      { type: TerrainType.Mountain, rise: 2, patchOnly: true as const }, { type: TerrainType.Mountain, rise: 2, patchOnly: true as const, patchBase: 0 },
      { type: TerrainType.Mountain, rise: 4, corners: ['fan', 'empty', 'empty', 'empty'] as never, patchOnly: true as const, patchBase: 3 },
      null,
    ];
    const side = Math.ceil(Math.sqrt(kinds.length)) - 1;
    const cells = Array.from({ length: (side + 1) ** 2 }, (_, i) => kinds[i] ?? null);
    const objects = trims.slice(0, 8).map((corners, i) => ({ catalogId: 'house', x: i % side, y: 0.5, rotation: ([0, 90, 180, 270] as const)[i % 4]!, rise: i, spanLength: i + 1, corners }));
    const r = record('a', { body: { w: side, h: side, cells, objects } });
    const back = ok(handedOut([r]).text).records[0]!;
    expect(back.body.cells).toEqual(cells);
    // A corner list of four squares states no cut, which a file leaves out.
    expect(back.body.objects).toEqual(objects.map(({ corners, ...o }) => ((corners as string[]).every((t) => t === 'square') ? o : { ...o, corners })));
  });

  it('[FILE-42] reads each field by the shape the file wrote it in, with no new version', () => {
    const r = record('a', { framing: FRAMING });
    const now = handedOut([r]).json as unknown as { version: number; records: Record<string, any>[]; manifest?: unknown };
    delete now.manifest;
    const before = { ...now.records[0]!, savedAt: r.savedAt, body: { ...r.body }, framing: FRAMING };
    const whole = ok(JSON.stringify(now)).records;
    // A file as version 2 wrote it, and files mixing the two shapes field by field.
    const shapes: Record<string, unknown>[] = [
      before,
      { ...now.records[0]!, savedAt: r.savedAt },
      { ...now.records[0]!, framing: FRAMING },
      { ...now.records[0]!, body: { ...r.body } },
      { ...before, body: { ...r.body, cells: now.records[0]!.body.cells } },
      { ...before, body: { ...now.records[0]!.body, cells: r.body.cells } },
      { ...before, savedAt: now.records[0]!.savedAt },
    ];
    expect(now.version).toBe(2);
    for (const shape of shapes) expect(ok(JSON.stringify({ ...now, records: [shape] })).records, JSON.stringify(shape).slice(0, 200)).toEqual(whole);
  });

  it('[FILE-42] keeps a time no text can state as the number it is, and refuses a time or cells that do not read', () => {
    for (const savedAt of [0, 1.5, 8.64e15 + 1, 1e300]) {
      const { json, text } = handedOut([record('a', { savedAt })]);
      expect(typeof (json.records[0] as unknown as { savedAt: unknown }).savedAt, String(savedAt)).toBe(savedAt === 0 ? 'string' : 'number');
      expect(ok(text).records[0]!.savedAt).toBe(savedAt);
    }
    const bad = (mutate: (r: any) => void) => {
      const f = JSON.parse(encodeBlueprints([record('a')]));
      mutate(f.records[0]);
      return decodeBlueprints(JSON.stringify(f));
    };
    for (const savedAt of ['', 'yesterday', '1969-12-31T23:59:59.000Z', null, true, [1], -1, NaN]) {
      expect(bad((r) => { r.savedAt = savedAt; }), JSON.stringify(savedAt)).toEqual({ error: 'malformed' });
    }
    expect(ok(JSON.stringify({ ...JSON.parse(encodeBlueprints([record('a')])), records: [{ ...JSON.parse(encodeBlueprints([record('a')])).records[0], savedAt: '2026-12-11' }] })).records[0]!.savedAt)
      .toBe(Date.UTC(2026, 11, 11));
    for (const cells of ['', '8*_', '10*_', '9*x', '4*_,t0:1,4*_', '4*_,t1:99,4*_', '4*_,t1,4*_', '0*_,9*_', 7, null, { 0: '_' }]) {
      expect(bad((r) => { r.body.cells = cells; }), JSON.stringify(cells)).toEqual({ error: 'malformed' });
    }
    expect(bad((r) => { r.body.objects[0].corners = 7; })).toEqual({ error: 'malformed' });
  });

  it('[BLUE-05] keeps a record\'s framing and pictures in the library across a reload', () => {
    const r = record('a', { framing: FRAMING });
    expect(admitBlueprintRecord(JSON.parse(JSON.stringify(storedBlueprintRecord(r))))).toEqual(r);
  });

  it('[BLUE-11] leaves the framing out of a file without thumbnails', () => {
    const file = encodeBlueprints([record('a', { framing: FRAMING })], { ...WHOLE_BLUEPRINT_FILE, pictures: false });
    expect(ok(file).records[0]!.framing).toBeUndefined();
  });

  it('[BLUE-11] reads a malformed framing as none and keeps the record', () => {
    const malformed: unknown[] = [
      'turned', { ...FRAMING, template: 7 }, { ...FRAMING, at: { x: 1.5, y: 2 } }, { ...FRAMING, at: { x: -3, y: 2 } },
      { ...FRAMING, flat: { x: 1, y: 2, width: -4, height: 2 } }, { ...FRAMING, flat: { x: 1, y: 2, width: 4, height: 2, turn: Infinity } },
      { ...FRAMING, lifted: { az: 30, el: 120, dist: 0.2 } }, { ...FRAMING, lifted: { az: 30, el: 30, dist: 0 } },
      { ...FRAMING, lifted: { eye: { x: 0, y: 1, z: 2 }, target: { x: 0, y: 0, z: 0 }, aspect: 1.7, part: { x: 0, y: 0, w: 2, h: 1 } } },
      { ...FRAMING, lifted: { eye: { x: 0, y: 1, z: 2 }, target: { x: 0, y: 0, z: 'far' }, aspect: 1.7, part: { x: 0, y: 0, w: 1, h: 1 } } },
    ];
    for (const framing of malformed) {
      const f = JSON.parse(encodeBlueprints([record('a')]));
      f.records[0].framing = framing;
      const r = ok(JSON.stringify(f)).records[0]!;
      expect(r.framing, JSON.stringify(framing)).toBeUndefined();
      expect(r.name).toBe('Plot a');
    }
    const seen = { ...FRAMING, lifted: { eye: { x: 0, y: 1, z: 2 }, target: { x: 0, y: 0, z: 0 }, aspect: 1.7, part: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 } } };
    expect(ok(encodeBlueprints([record('a', { framing: seen })])).records[0]!.framing).toEqual(seen);
  });

  it('[BLUE-11] reads a version 1 file\'s one folder as every record\'s', () => {
    const v1 = (folder?: string) => JSON.stringify({ format: 'petitmaker.blueprint', version: 1, ...(folder ? { folder } : {}), records: [record('a', { folder: 'Old' }), record('b')] });
    expect(ok(v1('Farm')).records.map((r) => r.folder)).toEqual(['Farm', 'Farm']);
    expect(ok(v1()).records.map((r) => r.folder)).toEqual([null, null]);
  });

  it('[BLUE-11] refuses a file from a newer version', () => {
    const file = JSON.parse(encodeBlueprints([record('a')]));
    file.version = 99;
    expect(decodeBlueprints(JSON.stringify(file))).toEqual({ error: 'too-new' });
  });

  it('[BLUE-11] refuses a planet file', () => {
    expect(decodeBlueprints(JSON.stringify({ format: 'petitmaker.planet', version: 2 }))).toEqual({ error: 'not-blueprint' });
    expect(decodeBlueprints('not json')).toEqual({ error: 'not-blueprint' });
  });

  it('[BLUE-11] keeps records naming unknown catalog items', () => {
    const r = record('a');
    const odd = { ...r, body: { ...r.body, objects: [{ catalogId: 'no-such-item', x: 0, y: 0, rotation: 0 as const, rise: 0 }] } };
    expect(ok(encodeBlueprints([odd])).records[0]!.body.objects[0]!.catalogId).toBe('no-such-item');
  });

  it('[BLUE-11] drops out-of-range numbers', () => {
    const bad = (mutate: (f: any) => void) => {
      const f = JSON.parse(encodeBlueprints([record('a')]));
      mutate(f);
      return decodeBlueprints(JSON.stringify(f));
    };
    expect(bad((f) => { f.records[0].body.w = 999; })).toEqual({ error: 'malformed' });
    expect(bad((f) => { f.records[0].body.objects[0].rotation = 45; })).toEqual({ error: 'malformed' });
    expect(bad((f) => { f.records[0].body.objects[0].rise = 10; })).toEqual({ error: 'malformed' });
    // Cells as lists, as files before version 3 and the library hold them.
    const listed = (mutate: (cells: any[]) => void) => bad((f) => { const cells = structuredClone(record('a').body.cells) as any[]; mutate(cells); f.records[0].body.cells = cells; });
    expect('error' in listed(() => {})).toBe(false);
    expect(listed((cells) => { cells.pop(); })).toEqual({ error: 'malformed' });
    expect(listed((cells) => { cells[4].rise = 10; })).toEqual({ error: 'malformed' });
    expect(listed((cells) => { cells[5].corners = ['x', 'x', 'x', 'x']; })).toEqual({ error: 'malformed' });
  });

  it('reads every name a file carries within the limit, never half an emoji and never the app\'s own folder', () => {
    const long = `${'a'.repeat(BLUEPRINT_NAME_MAX - 1)}🌸`;
    // A folder is read at the length an author's folder may show, and cut to a name where it is filed.
    const wide = 'a'.repeat(BLUEPRINT_FOLDER_LABEL_MAX - 1);
    const file = encodeBlueprints([
      record('a', { name: long, folder: EXAMPLES_FOLDER, author: `  ${long}`, origin: '   ' }), record('b', { folder: ` ${wide}🌸 ` }),
    ]);
    const back = ok(file);
    const cut = 'a'.repeat(BLUEPRINT_NAME_MAX - 1);
    expect(back.records[0]).toMatchObject({ name: cut, folder: EXAMPLES_FOLDER.trim(), author: cut, origin: null });
    expect(back.records[1]!.folder).toBe(wide);
  });

  it('admits a record without valid thumbnails with empty ones and drops unknown fields', () => {
    const f = JSON.parse(encodeBlueprints([record('a')]));
    f.records[0].thumbs = { flat: 'javascript:alert(1)' };
    f.records[0].extra = 1;
    const r = ok(JSON.stringify(f)).records[0]!;
    expect(r.thumbs).toEqual({ flat: '', lifted: '' });
    expect('extra' in r).toBe(false);
  });

  it('[BLUE-08] stands an object written off its ground on the ground under it, a ramp at the height it reaches', () => {
    // A 2 by 2 frame rests on 3 by 3 terrain cells; a lamp anchored at (0.5, 0.5) covers cell 4 alone,
    // and the first is written at the rise of cell 0, the higher ground diagonally beside it.
    const rises = new Map([[0, 2], [5, 1]]);
    const cells = Array.from({ length: 9 }, (_, i) => (rises.has(i) ? { type: TerrainType.Mountain, rise: rises.get(i)! } : null));
    const objects = [
      { catalogId: 'decoration-floradise-streetlamp', x: 0.5, y: 0.5, rotation: 0 as const, rise: 2 },
      { catalogId: 'decoration-floradise-streetlamp', x: 1.5, y: 0.5, rotation: 0 as const, rise: 0 },
      { catalogId: 'ramp-park-steps', x: 0, y: 0, rotation: 0 as const, rise: 1 },
    ];
    const r = record('a', { body: { w: 2, h: 2, cells, objects } });
    expect(ok(encodeBlueprints([r])).records[0]!.body.objects.map((o) => o.rise)).toEqual([0, 1, 1]);
  });
});

describe('a blueprint body writing one object many times over', () => {
  it('reads each standing once, keeping objects that differ in any way', () => {
    const rose = { catalogId: 'flower-rose', x: 1, y: 1, rotation: 0, rise: 0 };
    const body = admitBlueprintBody({
      w: 4, h: 4, cells: Array(25).fill(null),
      objects: [...Array.from({ length: 8 }, () => rose), { ...rose, rotation: 90 }, { ...rose, x: 2 }],
    });
    expect(body?.objects).toEqual([rose, { ...rose, rotation: 90 }, { ...rose, x: 2 }]);
  });
});
