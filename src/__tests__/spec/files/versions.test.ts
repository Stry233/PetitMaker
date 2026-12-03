/** Files from other versions: older formats brought up to date, newer ones refused, retired items replaced. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { CURRENT_VERSION } from '../../../io/save/format';
import { RETIRED_CATALOG_IDS } from '../../../config/catalog/retired-ids';
import { translateFor } from '../../../i18n/context';
import { templateAnchor } from '../../../core/model/landmarks';
import { placeObjectCommand } from '../../../core/model/command-build';
import { candidateObject } from '../../../tools/objects';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog';
import { doorOf, objectRect } from '../../../state/object-geometry';
import type { GridState } from '../../../core/model/types';
import { admitBlueprintRecord, decodeBlueprints, encodeBlueprints, storedBlueprintRecord, type BlueprintRecord } from '../../../io/blueprint';
import { decodeArrangement, encodeArrangement } from '../../../io/clipboard/payload';
import { arrangementOf } from '../../../tools/objects';
import type { BlueprintObject } from '../../../tools/blueprint';
import { inlandSquare } from '../../_support/legal-maps';
import { builtMap, exportJson, importCode, importToasts, inspect, installInto, preview, seen, shareCode } from './_files';

const fixture = (name: string): string => {
  const bytes = readFileSync(`src/__tests__/fixtures/saves/${name}`);
  return name.endsWith('.gz') ? gunzipSync(bytes).toString('utf8') : bytes.toString('utf8');
};

/** A road a person lays on open ground beside the built map's work. */
function withRoad() {
  const w = builtMap();
  const at = w.openGround(3, 3);
  const road = w.place('path-garden-stone', at.x + 1, at.y + 1);
  if (!road.ok) throw new Error(`the road was refused: ${road.refusedBy.join(', ')}`);
  return { w, road: road.id! };
}

describe('files from other versions', () => {
  spec('FILE-35', 'opens a map file written before three houses took the game\'s footprints with each door where it stood', async () => {
    const text = fixture('house-footprints-v3.json');
    const { state } = (await preview(text, 'old.json')).preview;
    // The player's house lost a cell each side of its door, the pine house a row at its back, and the
    // peach house, turned to face +x, the column away from its door.
    expect(state.objects.get('my-house')?.position).toEqual({ x: 19, y: 10 });
    expect(state.objects.get('pine-house')?.position).toEqual({ x: 29, y: 11 });
    expect(state.objects.get('peach-house')?.position).toEqual({ x: 41, y: 10 });
    expect(state.objects.get('my-door')?.position).toEqual({ x: 21, y: 14 });
    // Saved again, the map opens as it now stands.
    expect(seen((await preview(exportJson(state))).preview.state)).toBe(seen(state));
  });

  spec('FILE-35', 'opens a map file, its undo history and a share code written before a house\'s footprint changed with its door where it stood', async () => {
    const w = builtMap();
    const at = w.openGround(9, 8);
    const placed = w.place('building-myhouse', at.x + 2, at.y + 1);
    if (!placed.ok) throw new Error(`the house was refused: ${placed.refusedBy.join(', ')}`);
    const house = getCatalogItem('building-myhouse')!;
    const doorOn = (state: GridState) => {
      const o = [...state.objects.values()].find((v) => v.catalogId === house.id)!;
      return doorOf(objectRect(o), o.rotation);
    };
    const door = doorOn(w.state);
    const file = exportJson(w.state, ['annotations', 'history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    const code = await shareCode(w.state);
    __setCatalogItem({ ...house, width: 3, height: 4 });
    try {
      const { deps, installed } = installInto();
      expect((await preview(file)).commit(deps).status).toBe('imported');
      expect(doorOn(installed.state!)).toEqual(door);
      let undone = 0;
      while (installed.executor!.undo()) undone++;
      for (let i = 0; i < undone; i++) installed.executor!.redo();
      expect(doorOn(installed.state!)).toEqual(door);
      const shared = await importCode(code);
      if (!shared.ok) throw new Error(shared.error.code);
      expect(doorOn(shared.state)).toEqual(door);
    } finally {
      __setCatalogItem(house);
    }
  });

  spec('FILE-35', 'opens a blueprint file, a stored blueprint and a copy made before a house\'s footprint changed with its door where it stood', () => {
    const house = getCatalogItem('building-myhouse')!;
    const member: BlueprintObject = { catalogId: house.id, x: 2, y: 1, rotation: 90, rise: 0 };
    const doorAt = (m: BlueprintObject, origin = { x: 0, y: 0 }) =>
      doorOf(objectRect({ catalogId: m.catalogId, rotation: m.rotation, position: { x: origin.x + m.x, y: origin.y + m.y } }), m.rotation);
    const door = doorAt(member);
    const record: BlueprintRecord = {
      id: 'houses', name: 'Houses', folder: null, author: null, origin: null, savedAt: 1, appVersion: 'spec',
      body: { w: 10, h: 8, cells: new Array<null>(11 * 9).fill(null), objects: [member] }, thumbs: { flat: '', lifted: '' },
    };
    const file = encodeBlueprints([record]);
    const stored: unknown = JSON.parse(JSON.stringify(storedBlueprintRecord(record)));
    const copy = encodeArrangement(arrangementOf([member], { x: 0, y: 0 })!);
    __setCatalogItem({ ...house, width: 3, height: 4 });
    try {
      const read = decodeBlueprints(file);
      if ('error' in read) throw new Error(read.error);
      expect(doorAt(read.records[0]!.body.objects[0]!)).toEqual(door);
      expect(doorAt(admitBlueprintRecord(stored)!.body.objects[0]!)).toEqual(door);
      const pasted = decodeArrangement(copy);
      if (pasted.kind !== 'ok' || !pasted.arrangement) throw new Error(pasted.kind);
      expect(doorAt(pasted.arrangement.members[0]!, pasted.arrangement.origin)).toEqual(door);
    } finally {
      __setCatalogItem(house);
    }
  });

  spec('FILE-10', 'opens a file of an older format at the current layout, without the undo history recorded against the earlier landmarks', async () => {
    const text = fixture('landmarks-v2.json');
    const legacy = JSON.parse(text) as { version: number; history?: unknown };
    expect(legacy.version).toBeLessThan(CURRENT_VERSION);
    const inspection = await preview(text, 'old.json');
    const plaza = templateAnchor(inspection.preview.state.template)!;
    expect(inspection.preview.state.objects.get(plaza.id)?.position).toEqual({ x: plaza.x, y: plaza.y });

    // A step a person takes on the opened map, exported in today's format, opens with its undo.
    const { deps, installed } = installInto();
    expect(inspection.commit(deps).status).toBe('imported');
    const at = inlandSquare(installed.state!.template, 6, installed.state!);
    const tree = candidateObject(getCatalogItem('tree-apple')!, { x: at.x + 3, y: at.y + 3 }, 0, installed.state!, { id: 'tree' });
    expect(installed.executor!.execute(placeObjectCommand(tree)).success).toBe(true);
    const current = JSON.parse(exportJson(installed.state!, ['annotations', 'history'], {
      history: { entries: installed.executor!.getUndoEntries(), depth: 'all' },
    })) as { version: number; history: unknown };
    expect(current.version).toBe(CURRENT_VERSION);
    const today = installInto();
    (await preview(JSON.stringify(current))).commit(today.deps);
    expect(today.installed.executor!.canUndo()).toBe(true);

    // The same history in the older file was recorded against the earlier landmarks.
    const older = installInto();
    (await preview(JSON.stringify({ ...legacy, history: current.history }), 'old.json')).commit(older.deps);
    expect(older.installed.executor!.canUndo()).toBe(false);
    expect(older.installed.state!.objects.get(plaza.id)?.position).toEqual({ x: plaza.x, y: plaza.y });
  });

  spec('FILE-11', 'refuses a map file written by a newer version, asking the user to update', async () => {
    const file = JSON.parse(exportJson(builtMap().state)) as { version: number };
    file.version = CURRENT_VERSION + 1;
    const outcome = await inspect(JSON.stringify(file));
    expect(outcome).toEqual({ status: 'failed', code: 'future-version', source: 'json' });
    if (outcome.status !== 'failed') return;
    expect(importToasts(outcome)).toEqual([{ text: translateFor('en', 'import.fail_future'), tone: 'error' }]);
    expect(translateFor('en', 'import.fail_future')).toMatch(/update/i);
  });

  spec('FILE-14', 'opens every retired road of a released map file as the item that replaced it', async () => {
    const text = fixture('release-0.4.149-tafa-complex.json.gz');
    const retired = (JSON.parse(text) as { objects: { id: string; catalogId: string }[] }).objects
      .filter((o) => Object.hasOwn(RETIRED_CATALOG_IDS, o.catalogId));
    expect(retired.length).toBeGreaterThan(100);
    const { preview: opened } = await preview(text, 'tafa.json');
    // A road the current rules refuse where it stood is set aside for the repair, still as its replacement.
    const all = [...opened.state.objects.values(), ...(opened.report?.objects ?? []).map((o) => o.object)];
    const byId = new Map(all.map((o) => [o.id, o.catalogId]));
    for (const o of retired) expect(byId.get(o.id), o.id).toBe(RETIRED_CATALOG_IDS[o.catalogId]);
    expect(all.some((o) => Object.hasOwn(RETIRED_CATALOG_IDS, o.catalogId))).toBe(false);
  });

  spec('FILE-14', 'replays a retired item in imported undo history and a share code as its replacement', async () => {
    const { w, road } = withRoad();
    const exported = exportJson(w.state, ['annotations', 'history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    const older = JSON.parse(exported.replaceAll('"path-garden-stone"', '"road-stone"')) as { manifest: { integrity?: string } };
    delete older.manifest.integrity;
    const inspection = await preview(JSON.stringify(older));
    expect(inspection.preview.state.objects.get(road)?.catalogId).toBe('path-garden-stone');
    const { deps, installed } = installInto();
    expect(inspection.commit(deps)).toMatchObject({ status: 'imported', warnings: [] });
    let undone = 0;
    while (installed.executor!.undo()) undone++;
    expect(installed.state!.objects.has(road)).toBe(false);
    for (let i = 0; i < undone; i++) installed.executor!.redo();
    expect(installed.state!.objects.get(road)?.catalogId).toBe('path-garden-stone');
    expect(seen(installed.state!)).toBe(seen(w.state));

    // A map shared before the retirement carries the old name in its code.
    const before = seen(w.state);
    w.state.objects.get(road)!.catalogId = 'road-stone';
    const result = await importCode(await shareCode(w.state));
    if (!result.ok) throw new Error(result.error.code);
    expect([...result.state.objects.values()].filter((o) => o.catalogId === 'path-garden-stone')).toHaveLength(1);
    expect(seen(result.state)).toBe(before);
  });

  spec('FILE-14', 'opens the small trading rack of a released map file as the medium one, standing and turned as it was', async () => {
    const text = fixture('hexia-plaza-frame-1.5.557.json.gz');
    const racks = (JSON.parse(text) as { objects: { id: string; catalogId: string; x: number; y: number; rotation: number }[] }).objects
      .filter((o) => o.catalogId === 'building-stall');
    expect(racks.length).toBeGreaterThan(0);
    const { preview: opened } = await preview(text, 'hexia.json');
    expect(opened.report?.objects.filter((o) => racks.some((r) => r.id === o.object.id)) ?? []).toEqual([]);
    for (const r of racks) {
      const o = opened.state.objects.get(r.id);
      expect(o && { catalogId: o.catalogId, ...o.position, rotation: o.rotation }, r.id)
        .toEqual({ catalogId: 'other-medium-trading-rack', x: r.x, y: r.y, rotation: r.rotation });
    }
  });

  spec('FILE-14', 'opens the small trading rack of an older map file, its undo history and its share code as the medium one', async () => {
    const w = builtMap();
    const at = w.openGround(4, 3);
    const placed = [w.place('other-medium-trading-rack', at.x + 1, at.y + 1, { rotation: 90 }), w.place('other-medium-trading-rack', at.x + 3, at.y + 1)];
    if (!placed.every((p) => p.ok)) throw new Error('a rack was refused');
    const racks = placed.map((p) => p.id!);
    const before = seen(w.state);
    const exported = exportJson(w.state, ['annotations', 'history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    const older = JSON.parse(exported.replaceAll('"other-medium-trading-rack"', '"building-stall"')) as { manifest: { integrity?: string } };
    delete older.manifest.integrity;
    const inspection = await preview(JSON.stringify(older));
    expect(inspection.preview.report?.objects ?? []).toEqual([]);
    expect(seen(inspection.preview.state)).toBe(before);
    const { deps, installed } = installInto();
    expect(inspection.commit(deps)).toMatchObject({ status: 'imported', warnings: [] });
    let undone = 0;
    while (installed.executor!.undo()) undone++;
    for (const id of racks) expect(installed.state!.objects.has(id)).toBe(false);
    for (let i = 0; i < undone; i++) installed.executor!.redo();
    expect(seen(installed.state!)).toBe(before);

    for (const id of racks) w.state.objects.get(id)!.catalogId = 'building-stall';
    const result = await importCode(await shareCode(w.state));
    if (!result.ok) throw new Error(result.error.code);
    expect([...result.state.objects.values()].filter((o) => o.catalogId === 'other-medium-trading-rack')).toHaveLength(2);
    expect(seen(result.state)).toBe(before);
  });

  spec('FILE-14', 'opens a retired item in a blueprint file and a copy as its replacement', () => {
    const objects = ['road-stone', 'building-stall'].map((catalogId, i) => ({ catalogId, x: 1 + i * 2, y: 1, rotation: 0 as const, rise: 0 }));
    const body = { w: 4, h: 4, cells: new Array<null>(25).fill(null), objects };
    const file = JSON.stringify({ format: 'petitmaker.blueprint', version: 2, records: [{ id: 'kept', name: 'Kept', folder: null, author: null, origin: null, savedAt: 1, appVersion: 'old', body, thumbs: {} }] });
    const read = decodeBlueprints(file);
    if ('error' in read) throw new Error(read.error);
    expect(read.records[0]!.body.objects.map((o) => o.catalogId)).toEqual(['path-garden-stone', 'other-medium-trading-rack']);
    const members = objects.map((o) => ({ id: o.catalogId, x: o.x, y: 0, r: 0, z: 0 }));
    const pasted = decodeArrangement(JSON.stringify({ petitmaker: 'objects', v: 1, members }));
    expect(pasted.kind === 'ok' && pasted.arrangement?.members.map((m) => m.catalogId)).toEqual(['path-garden-stone', 'other-medium-trading-rack']);
  });
});
