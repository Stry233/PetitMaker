import { describe, it, expect } from 'vitest';
import { carrying, serializeWithSections, sectionSizeFormats, type ExportJsonOptions, type SectionKey } from '../../../io/save/sections';
import { verifyIntegrity } from '../../../io/save/records/manifest';
import { serialize } from '../../../io/save/json-codec';
import { deserialize } from '../../_support/save-file';
import { makeState, makeExecutor } from '../../_support/map-state';
import { roundLoad } from '../../../core/model/load';
import { catalogLoadValue } from '../../../state/catalog/catalog';
import { SHOP_CURRENCIES } from '../../../config/catalog/shop-currencies';
import { soldItem, soldSets, unpricedItem } from '../../_support/shop-items';
import { placedLoad } from '../../../state/map/map-stats';
import { CommandType, TerrainType } from '../../../core/model/types';
import { MAP_FILE_FORMAT, type PersistedCamera } from '../../../io/save/format';
import { applyOptionalSections } from '../../../io/import/sections-restore';
import { defaultConfig } from '../../../tools/generation/recipe';
import { exportable } from '../../_support/exportable';

const BASE_KEYS: SectionKey[] = ['annotations', 'notes', 'provenance'];
const BASE = { carry: carrying(...BASE_KEYS), pretty: false };
/** The base sections with `on` added and `off` taken out. */
const with_ = (on: SectionKey[], off: SectionKey[] = []) => carrying(...[...BASE_KEYS, ...on].filter((k) => !off.includes(k)));
/** The section sizes the export window shows for `state`, in the chosen format. */
const sizesOf = (state: ReturnType<typeof makeState>, opts: ExportJsonOptions, pretty = false) => sectionSizeFormats(exportable(state), opts)[pretty ? 'pretty' : 'compact'];
/** The statistics section an export carrying it writes. */
const statsOf = (state: ReturnType<typeof makeState>) => JSON.parse(serializeWithSections(exportable(state), { ...BASE, carry: with_(['stats']) })).stats;

function edited() {
  const s = makeState(16, 16);
  for (let x = 2; x < 8; x++) s.cells[4]![x]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
  return s;
}

describe('serializeWithSections', () => {
  it('[FILE-42] opens an exported map file with the format marker a blueprint file and a planet file open with, which a plain save record lacks', () => {
    const s = edited();
    const out = JSON.parse(serializeWithSections(exportable(s), { ...BASE }));
    expect(Object.keys(out).slice(0, 2)).toEqual(['format', 'version']);
    expect(out.format).toBe(MAP_FILE_FORMAT);
    expect(JSON.parse(serialize(s))).not.toHaveProperty('format');
    // The marker changes nothing of what the file opens as.
    const { format: _format, manifest: _manifest, ...unmarked } = out;
    const cellsOf = (file: object): string => JSON.parse(serialize(deserialize(JSON.stringify(file), s.template))).cells;
    expect(cellsOf(out)).toBe(cellsOf(unmarked));
  });

  it('no options ≈ plain serialize + manifest (loads with today\'s loader)', () => {
    const s = edited();
    const out = JSON.parse(serializeWithSections(exportable(s), { ...BASE }));
    const plain = JSON.parse(serialize(s));
    expect(out.cells).toBe(plain.cells);
    expect(out.manifest.saveVersion).toBe(plain.version);
    const back = deserialize(JSON.stringify(out), s.template);
    expect(JSON.parse(serialize(back)).cells).toBe(plain.cells);
  });
  it('notes round-trip through serialize/deserialize', () => {
    const s = edited();
    s.notes = { title: 'My Island', description: 'a first draft' };
    const back = deserialize(serialize(s), s.template);
    expect(back.notes).toEqual({ title: 'My Island', description: 'a first draft' });
  });
  it('drops the retired author field and clamps the title and description on load', () => {
    const s = makeState(8, 8);
    s.notes = { title: 'T'.repeat(60), description: 'D'.repeat(260) };
    const parsed = JSON.parse(serialize(s)) as { notes: Record<string, unknown> };
    parsed.notes.author = 'someone';
    const back = deserialize(JSON.stringify(parsed), s.template);
    expect(back.notes).toEqual({ title: 'T'.repeat(48), description: 'D'.repeat(200) });
  });
  it('can omit annotations independently of notes without changing the working map', () => {
    const state = edited();
    state.annotations = {
      items: [{ kind: 'chip', id: 'garden-marker', x: 3, y: 4, tag: 'garden', size: 'm', color: '#B4D8A2' }],
      visible: false,
      locked: true,
    };
    state.notes = { title: 'Garden plan', description: 'Creator notes' };
    const original = JSON.parse(serialize(state));
    for (const pretty of [false, true]) {
      const kept = JSON.parse(serializeWithSections(exportable(state), { ...BASE, pretty, carry: with_([], ['notes']) }));
      expect(kept.annotations).toEqual(state.annotations);
      expect(kept.notes).toBeUndefined();
      const options = { ...BASE, pretty, carry: with_([], ['annotations']) };
      const json = serializeWithSections(exportable(state), options);
      const omitted = JSON.parse(json);
      expect(omitted.annotations).toBeUndefined();
      expect(omitted.notes).toEqual(state.notes);
      expect(verifyIntegrity(omitted)).toBe('ok');
      const restored = deserialize(json, state.template);
      expect(restored.annotations).toBeUndefined();
      expect(restored.cells).toEqual(state.cells);
      expect(restored.notes).toEqual(state.notes);
      const includedSizes = sizesOf(state, { ...BASE, pretty }, pretty);
      const omittedSizes = sizesOf(state, options, pretty);
      expect(includedSizes.annotations).toBeGreaterThan(0);
      expect(omittedSizes.annotations).toBe(0);
      expect(omittedSizes.core).toBe(includedSizes.core);
    }
    expect(JSON.parse(serialize(state))).toEqual({ ...original, metadata: expect.any(Object) });
  });
  it('generation + session + stats + catalogInfo sections appear on demand', () => {
    const s = edited();
    s.generation = defaultConfig('designed', { maxElevation: 8, seed: 7 });
    const out = JSON.parse(serializeWithSections(exportable(s), {
      ...BASE, carry: with_(['generation', 'stats', 'catalog', 'session']),
      session: { lockedLayers: [2], camera: { view2d: { x: 1, y: 2, zoom: 1.5 } } },
    }));
    expect(out.generation.seed).toBe(7);
    expect(out.session).toEqual({ v: 1, lockedLayers: [2] });
    expect(out.camera).toEqual({ view2d: { x: 1, y: 2, zoom: 1.5 } });
    expect(out.stats.cells.byType.mountain).toBe(6);
    expect(out.catalogInfo).toBeTypeOf('object');
  });
  it('includeProvenance:false strips provenance', () => {
    // A fresh makeState has no provenance; a deserialize round-trip creates it (markLegacyUnknown).
    const base = edited();
    const s = deserialize(serialize(base), base.template);
    expect(JSON.parse(serialize(s)).provenance).toBeDefined(); // fixture guard: there is something to strip
    expect(JSON.parse(serializeWithSections(exportable(s), { ...BASE })).provenance).toBeDefined();
    const out = JSON.parse(serializeWithSections(exportable(s), { ...BASE, carry: with_([], ['provenance']) }));
    expect(out.provenance).toBeUndefined();
  });
  it('section sizes: non-zero core, zero for absent sections', () => {
    const sizes = sizesOf(edited(), { ...BASE });
    expect(sizes.core).toBeGreaterThan(50);
    expect(sizes.history).toBe(0);
  });
  it('pretty output is larger and still loads', () => {
    const s = edited();
    const mini = serializeWithSections(exportable(s), { ...BASE });
    const pretty = serializeWithSections(exportable(s), { ...BASE, pretty: true });
    expect(pretty.length).toBeGreaterThan(mini.length);
    expect(() => deserialize(pretty, s.template)).not.toThrow();
  });
  it.each([false, true])('[FILE-67] measures each part as the file writes it, so the parts add up to the file less its seal (pretty %s)', (pretty) => {
    const s = edited();
    const executor = makeExecutor(s);
    for (let step = 0; step < 6; step++) {
      const cells = [{ x: 2 + step, y: 10 }, { x: 2 + step, y: 11 }];
      expect(executor.execute({ type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 1 }).success).toBe(true);
    }
    s.notes = { title: 'Harbour', description: 'Boats\nand nets' };
    const opts: ExportJsonOptions = {
      carry: carrying('annotations', 'notes', 'provenance', 'history', 'session', 'stats', 'catalog'),
      history: { entries: executor.getUndoEntries(), depth: 'all' }, session: { lockedLayers: [1] }, pretty,
    };
    const sizes = sizesOf(s, opts, pretty);
    const parts = Object.values(sizes).reduce((sum, size) => sum + size, 0);
    const file = new Blob([serializeWithSections(exportable(s), opts)]).size;
    // The seal is the manifest's integrity code, written as the file is.
    expect(file - parts).toBeGreaterThanOrEqual(0);
    expect(file - parts).toBeLessThan(64);
  });
  it('measures larger sections pretty-printed than compact (so the estimate tracks Pretty-print)', () => {
    const s = edited();
    const opts = { ...BASE, carry: with_(['stats']) };
    const compact = sizesOf(s, opts);
    const pretty = sizesOf(s, opts, true);
    // A structured section (stats: nested objects) is meaningfully bigger pretty-printed.
    expect(pretty.stats).toBeGreaterThan(compact.stats);
    expect(pretty.core).toBeGreaterThanOrEqual(compact.core);
  });

  describe('integrity code', () => {
    it('embeds a manifest.integrity code that verifies as ok on an untouched export', () => {
      const s = edited();
      const parsed = JSON.parse(serializeWithSections(exportable(s), { ...BASE }));
      expect(typeof parsed.manifest.integrity).toBe('string');
      expect(verifyIntegrity(parsed)).toBe('ok');
    });
    it('is format-independent: pretty vs compact both verify ok', () => {
      const s = edited();
      expect(verifyIntegrity(JSON.parse(serializeWithSections(exportable(s), { ...BASE, pretty: true })))).toBe('ok');
      expect(verifyIntegrity(JSON.parse(serializeWithSections(exportable(s), { ...BASE, pretty: false })))).toBe('ok');
    });
    it('detects a hand-edited value as modified', () => {
      const s = edited();
      const parsed = JSON.parse(serializeWithSections(exportable(s), { ...BASE }));
      parsed.cells = parsed.cells + ',t1:1'; // tamper with the terrain payload
      expect(verifyIntegrity(parsed)).toBe('modified');
    });
    it('detects an edit even inside a section (e.g. notes)', () => {
      const s = edited();
      const parsed = JSON.parse(serializeWithSections(exportable(s), { ...BASE, notes: { title: 'orig' } }));
      parsed.notes.title = 'hacked';
      expect(verifyIntegrity(parsed)).toBe('modified');
    });
    it('reports absent when there is no integrity code (legacy / hand-made / plain serialize)', () => {
      const s = edited();
      expect(verifyIntegrity(JSON.parse(serialize(s)))).toBe('absent'); // plain autosave-shape file
      expect(verifyIntegrity(null)).toBe('absent');
      expect(verifyIntegrity({ manifest: {} })).toBe('absent');
    });
  });
});

describe('the statistics section', () => {
  it('sums decimal loads without floating-point residue', () => {
    const s = makeState();
    for (let i = 0; i < 3; i++) {
      s.objects.set(`apple-${i}`, { id: `apple-${i}`, catalogId: 'tree-apple', position: { x: 2 + 2 * i, y: 2 }, rotation: 0, elevation: 0 });
    }
    expect(statsOf(s).load.total).toBe(roundLoad(3 * catalogLoadValue('tree-apple')));
    expect(String(statsOf(s).load.total)).not.toMatch(/\d{6,}/);
  });

  it('counts a patch-only object as standing on the map but carrying no load, as the editor does', () => {
    const s = makeState();
    s.objects.set('apple', { id: 'apple', catalogId: 'tree-apple', position: { x: 2, y: 2 }, rotation: 0, elevation: 0 });
    s.objects.set('patch', { id: 'patch', catalogId: 'tree-apple', position: { x: 6, y: 2 }, rotation: 0, elevation: 0, patchOnly: true });
    const stats = statsOf(s);
    expect(stats.objects.total).toBe(2);
    expect(stats.load.total).toBe(catalogLoadValue('tree-apple'));
    expect(stats.load.total).toBe(placedLoad(s.objects.get('apple')!) + placedLoad(s.objects.get('patch')!));
  });
});

/** The whole loop: real edits, an export carrying every section, a plain load, the sections restored
 *  over a fresh executor, then an undo that reverts the imported stroke. */
describe('a sectioned save, exported and opened again', () => {
  it('round-trips cells/objects/notes and restores an undoable history', () => {
    // Five PaintTerrain commands, then commitStroke.
    const state = makeState(16, 16);
    const exec = makeExecutor(state);
    const startSize = exec.beginStroke();
    for (let i = 0; i < 5; i++) {
      const result = exec.execute({
        type: CommandType.PaintTerrain,
        cells: [{ x: 2 + i, y: 3 }],
        terrainType: TerrainType.Mountain,
        elevation: 1,
      });
      expect(result.success).toBe(true);
    }
    const violations = startSize.commit();
    expect(violations).toEqual([]);
    // commitStroke folds the five paints into one undo entry: a gesture is one atomic undo step.
    expect(exec.historyDepth()).toBe(1);

    state.notes = { title: 'E2E Island', description: 'built by the e2e test' };
    state.generation = defaultConfig('designed', { maxElevation: 8, seed: 123 });

    const entries = exec.getUndoEntries();
    expect(entries.length).toBe(1);
    const json = serializeWithSections(exportable(state), {
      carry: carrying('annotations', 'notes', 'generation', 'provenance', 'history', 'session', 'stats', 'catalog'),
      notes: state.notes,
      history: { entries, depth: 'all' },
      session: { lockedLayers: [2, 4], camera: { view2d: { x: 10, y: 20, zoom: 1.5 }, view3d: { az: 15, el: 35, dist: 1.2 } } },
      pretty: false,
    });

    const raw = JSON.parse(json) as Record<string, unknown>;
    expect(raw.generation).toBeDefined();
    expect(raw.history).toBeDefined();
    expect(raw.session).toBeDefined();
    expect(raw.stats).toBeDefined();
    expect(raw.catalogInfo).toBeDefined();
    expect(raw.manifest).toBeDefined();
    expect(raw.provenance).toBeDefined();

    // A plain deserialize ignores every extra top-level key; cells, objects and notes match the source.
    const back = deserialize(json, state.template);
    expect(back.notes).toEqual(state.notes);
    expect(back.cells[3]![2]!.terrain).toEqual({ type: TerrainType.Mountain, elevation: 1 });
    expect(back.cells[3]![6]!.terrain).toEqual({ type: TerrainType.Mountain, elevation: 1 });
    expect(back.objects.size).toBe(state.objects.size);
    for (const [id, obj] of state.objects) {
      if (obj.locked) continue; // the plaza is recreated fresh from the template, not round-tripped
      expect(back.objects.get(id)).toEqual(obj);
    }

    // applyOptionalSections restores generation, session and history on a fresh executor.
    const freshExec = makeExecutor(back);
    const locked: number[] = [];
    let camera: PersistedCamera | null = null;
    expect(freshExec.canUndo()).toBe(false);

    const result = applyOptionalSections(raw, {
      executor: freshExec,
      state: back,
      setLayerLocked: (layer) => locked.push(layer),
      setCamera: (c) => { camera = c; },
    });

    expect(result.restored.sort()).toEqual(['generation', 'history', 'session']);
    expect(result.dropped).toEqual([]);
    expect(back.generation?.seed).toBe(123);
    expect(locked).toEqual([2, 4]);
    expect(camera).toEqual({ view2d: { x: 10, y: 20, zoom: 1.5 }, view3d: { az: 15, el: 35, dist: 1.2 } });
    expect(raw.session).toEqual({ v: 1, lockedLayers: [2, 4] });

    expect(freshExec.canUndo()).toBe(true);
    freshExec.undo();
    // The stroke is one undo entry, so a single undo reverts every painted cell, including the last (x=6, y=3).
    expect(back.cells[3]![6]!.terrain).toBeNull();
    expect(back.cells[3]![2]!.terrain).toBeNull();
  });

  it('[FILE-41] carries what the map costs at the shops, one total per currency: priced items by their count, a road and a set once, the rest counted as unpriced', () => {
    const [main, second] = SHOP_CURRENCIES;
    const [priced, other, road, unpriced] = [soldItem(main.id), soldItem(second.id), soldItem(main.id, true), unpricedItem()];
    const inSet = soldSets()[0]!;
    const set = inSet[0]!.shopPrice!;
    const s = makeState();
    const put = (id: string, catalogId: string, x: number, y: number) => s.objects.set(id, { id, catalogId, position: { x, y }, rotation: 0, elevation: 0 });
    put('a', priced.id, 2, 2); put('b', priced.id, 6, 2); put('c', unpriced.id, 10, 2); put('d', other.id, 14, 2);
    for (let x = 0; x < 8; x++) put(`r${x}`, road.id, x, 10);
    put('p', inSet[0]!.id, 2, 14); put('q', inSet[1]!.id, 4, 14); put('q2', inSet[1]!.id, 6, 14);
    const sums = new Map<string, number>();
    const add = (currency: string, amount: number) => sums.set(currency, (sums.get(currency) ?? 0) + amount);
    add(main.id, 2 * priced.shopPrice!.amount + road.shopPrice!.amount); add(second.id, other.shopPrice!.amount); add(set.currency, set.amount);
    const totals = SHOP_CURRENCIES.flatMap((c) => (sums.has(c.id) ? [{ amount: sums.get(c.id)!, currency: c.name }] : []));
    expect(statsOf(s).cost).toEqual({ totals, unpriced: 1 });

    const info = JSON.parse(serializeWithSections(exportable(s), { ...BASE, carry: with_(['catalog']) })).catalogInfo;
    expect(info[priced.id].shopPrice).toEqual({ amount: priced.shopPrice!.amount, currency: main.name });
    expect(info[other.id].shopPrice).toEqual({ amount: other.shopPrice!.amount, currency: second.name });
    expect(info[road.id].shopPrice).toEqual({ amount: road.shopPrice!.amount, currency: main.name });
    expect(info[inSet[0]!.id].shopPrice).toEqual({ amount: set.amount, currency: SHOP_CURRENCIES.find((c) => c.id === set.currency)!.name, set: set.set });
    expect(info[inSet[1]!.id].shopPrice).toEqual(info[inSet[0]!.id].shopPrice);
    expect('shopPrice' in info[unpriced.id]).toBe(false);
  });

  it('[FILE-41] writes the same map whether or not the cost is carried, and opens a file that carries it', () => {
    const priced = soldItem(SHOP_CURRENCIES[0].id);
    const s = makeState();
    s.objects.set('a', { id: 'a', catalogId: priced.id, position: { x: 2, y: 2 }, rotation: 0, elevation: 0 });
    const withCost = serializeWithSections(exportable(s), { ...BASE, carry: with_(['stats', 'catalog']) });
    const without = serializeWithSections(exportable(s), BASE);
    expect(JSON.parse(withCost).objects).toEqual(JSON.parse(without).objects);
    expect([...deserialize(withCost, s.template).objects.values()]).toEqual([...deserialize(without, s.template).objects.values()]);
  });
});
