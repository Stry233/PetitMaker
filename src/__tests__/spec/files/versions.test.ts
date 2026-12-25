/** Files from other versions: older formats brought up to date, newer ones refused, retired items replaced. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { CURRENT_VERSION } from '../../../io/save/format';
import { RETIRED_CATALOG_IDS } from '../../../config/catalog/retired-ids';
import { translateFor } from '../../../i18n/context';
import { templateAnchor } from '../../../core/model/planet/landmarks';
import { placeObjectCommand } from '../../../core/model/command-build';
import { candidateObject } from '../../../tools/objects';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog/catalog';
import { doorOf, objectRect } from '../../../state/objects/object-geometry';
import type { GridState, MacroCoord, Rotation } from '../../../core/model/types';
import { rampOrientation } from '../../../core/domain/terrain/ramp-span';
import { admitBlueprintRecord, decodeBlueprints, encodeBlueprints, storedBlueprintRecord, type BlueprintRecord } from '../../../io/blueprint';
import { decodeArrangement, encodeArrangement } from '../../../io/clipboard/payload';
import { arrangementOf } from '../../../tools/objects';
import type { BlueprintObject } from '../../../tools/blueprint';
import { inlandSquare } from '../../_support/legal-maps';
import { openSave } from '../../../io/save/open-save';
import { CLIFF_RAMPS, builtMap, exportJson, houseInGems, rampStaircase, rampsOnCliffs, importCode, importToasts, inspect, installInto, preview, repaired, saplingsByHouse, saplingsStandClear, seen, setAside, shareCode } from './_files';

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
    // The player's house lost a cell each side of its door and gained a row at its back; the pine house
    // and the peach house, turned to face +x, each lost the line of cells along one side of its door.
    expect(state.objects.get('my-house')?.position).toEqual({ x: 19, y: 9 });
    expect(state.objects.get('pine-house')?.position).toEqual({ x: 29, y: 10 });
    expect(state.objects.get('peach-house')?.position).toEqual({ x: 40, y: 10 });
    expect(state.objects.get('my-door')?.position).toEqual({ x: 21, y: 14 });
    // Saved again, the map opens as it now stands.
    expect(seen((await preview(exportJson(state))).preview.state)).toBe(seen(state));
  });

  spec('EDIT-20', 'opens a map file holding road shapes the editor no longer makes with those tiles whole, and says nothing', async () => {
    const text = fixture('road-cuts-retired.json');
    const { preview: opened } = await preview(text, 'old.json');
    expect(opened.warnings).toEqual([]);
    const cut = (x: number, y: number) => [...opened.state.objects.values()].find((o) => o.position.x === x && o.position.y === y)?.corners;
    // A lone tile cut round, cut straight and with both far corners cut; an end tile cut straight and
    // with both far corners cut; a corner tile and an end tile of a checker surface cut round.
    for (const [x, y] of [[102, 70], [106, 70], [110, 70], [103, 74], [107, 74], [110, 79], [103, 82]] as const) expect(cut(x, y), `${x},${y}`).toBeUndefined();
    // An end tile's far corner round, and a corner tile's outer corner round and straight, as written.
    expect([cut(111, 74), cut(102, 79), cut(106, 79)]).toEqual([
      ['square', 'square', 'square', 'fan'], ['square', 'square', 'square', 'fan'], ['square', 'square', 'tri-NE', 'tri-NE'],
    ]);
    // Saved again, the map opens as it now stands.
    expect(seen((await preview(exportJson(opened.state))).preview.state)).toBe(seen(opened.state));
  });

  spec('FILE-35', 'opens a map file written with two-cell ramps with each ramp on its cliff and its run a cell further down', async () => {
    const text = fixture('ramp-footprints-v3.json');
    const { preview: opened } = await preview(text, 'old.json');
    // A plateau over rows and columns 75 to 80 and a ramp down each side, written two cells long: the
    // ramps facing +y and +x stored from their high cells, those facing -y and -x two cells back.
    const at = (id: string) => opened.state.objects.get(id);
    expect(at('spec-ramp-grassy-0')).toMatchObject({ rotation: 0, position: { x: 109, y: 80 }, elevation: 1 });
    expect(at('spec-ramp-park-steps-1')).toMatchObject({ rotation: 90, position: { x: 112, y: 77 }, elevation: 1 });
    expect(at('spec-ramp-plank-2')).toMatchObject({ rotation: 180, position: { x: 109.5, y: 72 }, elevation: 1 });
    expect(at('spec-ramp-teak-stair-3')).toMatchObject({ rotation: 270, position: { x: 104, y: 77 }, elevation: 1 });
    expect(opened.report?.objects ?? []).toEqual([]);
    for (const o of opened.state.objects.values()) {
      if (o.id.startsWith('spec-ramp')) expect(objectRect(o)[o.rotation % 180 === 0 ? 'h' : 'w'], o.id).toBe(3);
    }
    // Its undo history replays onto the ramps where they now stand.
    const { deps, installed } = installInto();
    expect((await preview(text, 'old.json')).commit(deps).status).toBe('imported');
    let undone = 0;
    while (installed.executor!.undo()) undone++;
    expect(undone).toBeGreaterThan(0);
    for (let i = 0; i < undone; i++) installed.executor!.redo();
    expect(seen(installed.state!)).toBe(seen(opened.state));
    expect(seen((await preview(exportJson(opened.state))).preview.state)).toBe(seen(opened.state));
  });

  spec('FILE-35', 'opens a map file, its undo history, a share code, a blueprint and a copy written before ramps grew with each ramp on its cliff', async () => {
    const w = rampsOnCliffs();
    const isRamp = (o: { catalogId: string }) => CLIFF_RAMPS.some((id) => id === o.catalogId);
    const ends = (objects: Iterable<{ catalogId: string; rotation: Rotation; position: MacroCoord }>) =>
      [...objects].filter(isRamp).map((o) => {
        const r = objectRect(o), { spanAxis, highAtStart } = rampOrientation(o.rotation);
        const [start, len] = spanAxis === 'y' ? [r.y, r.h] : [r.x, r.w];
        return { id: o.catalogId, cliff: highAtStart ? start : start + len, low: highAtStart ? start + len : start, across: spanAxis === 'y' ? r.x : r.y };
      }).sort((a, b) => a.id.localeCompare(b.id));
    const before = ends(w.state.objects.values());
    // Each ramp a cell longer: its cliff end where it stood, its low end a cell further down.
    const grown = before.map((e) => ({ ...e, low: e.low + Math.sign(e.low - e.cliff) }));
    const file = exportJson(w.state, ['annotations', 'history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    const code = await shareCode(w.state);
    const placed = [...w.state.objects.values()].filter(isRamp);
    const frame = { x: Math.min(...placed.map((o) => Math.floor(o.position.x))) - 2, y: Math.min(...placed.map((o) => Math.floor(o.position.y))) - 2 };
    const members: BlueprintObject[] = placed.map((o) => ({
      catalogId: o.catalogId, x: o.position.x - frame.x, y: o.position.y - frame.y, rotation: o.rotation, rise: 0,
    }));
    const record: BlueprintRecord = {
      id: 'ramps', name: 'Ramps', folder: null, author: null, origin: null, savedAt: 1, appVersion: 'spec',
      body: { w: 16, h: 16, cells: new Array<null>(17 * 17).fill(null), objects: members }, thumbs: { flat: '', lifted: '' },
    };
    const blueprint = encodeBlueprints([record]);
    const copy = encodeArrangement(arrangementOf(members, { x: 0, y: 0 })!);
    const items = CLIFF_RAMPS.map((id) => getCatalogItem(id)!);
    for (const item of items) __setCatalogItem({ ...item, height: item.height + 1 });
    const asMembers = (ms: readonly BlueprintObject[], origin = { x: 0, y: 0 }) =>
      ms.map((m) => ({ catalogId: m.catalogId, rotation: m.rotation, position: { x: frame.x + origin.x + m.x, y: frame.y + origin.y + m.y } }));
    try {
      const { deps, installed } = installInto();
      expect((await preview(file)).commit(deps).status).toBe('imported');
      expect(ends(installed.state!.objects.values())).toEqual(grown);
      let undone = 0;
      while (installed.executor!.undo()) undone++;
      for (let i = 0; i < undone; i++) installed.executor!.redo();
      expect(ends(installed.state!.objects.values())).toEqual(grown);
      const shared = await importCode(code);
      if (!shared.ok) throw new Error(shared.error.code);
      if (shared.kind !== 'map') throw new Error('the code carries blueprints, not a map');
      expect(ends(shared.state.objects.values())).toEqual(grown);
      const read = decodeBlueprints(blueprint);
      if ('error' in read) throw new Error(read.error);
      expect(ends(asMembers(read.records[0]!.body.objects))).toEqual(grown);
      const pasted = decodeArrangement(copy);
      if (pasted.kind !== 'ok' || !pasted.arrangement) throw new Error(pasted.kind);
      expect(ends(asMembers(pasted.arrangement.members, pasted.arrangement.origin))).toEqual(grown);
    } finally {
      for (const item of items) __setCatalogItem(item);
    }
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
      if (shared.kind !== 'map') throw new Error('the code carries blueprints, not a map');
      expect(doorOn(shared.state)).toEqual(door);
    } finally {
      __setCatalogItem(house);
    }
  });

  spec('FILE-35', 'opens a map file whose undo history holds a house since taken off the map, and Undo puts the house back where it stood, export after export', async () => {
    const w = builtMap();
    const at = w.openGround(9, 8);
    const placed = w.place('building-myhouse', at.x + 2, at.y + 1);
    if (!placed.ok) throw new Error(`the house was refused: ${placed.refusedBy.join(', ')}`);
    const stood = { ...w.object(placed.id!)!.position };
    expect(w.remove(placed.id!).ok).toBe(true);
    let file = exportJson(w.state, ['history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    for (let round = 0; round < 3; round++) {
      const { deps, installed } = installInto();
      expect((await preview(file)).commit(deps).status).toBe('imported');
      expect(installed.executor!.undo()).toBe(true);
      expect([...installed.state!.objects.values()].find((o) => o.catalogId === 'building-myhouse')!.position).toEqual(stood);
      installed.executor!.redo();
      file = exportJson(installed.state!, ['history'], { history: { entries: installed.executor!.getUndoEntries(), depth: 'all' } });
    }
  });

  spec('FILE-35', 'opens a map file whose house grew onto what stood around it with the house where its door stood and what it now reaches set aside', async () => {
    const { w, grow } = houseInGems();
    const doorOn = (state: GridState) => {
      const o = [...state.objects.values()].find((v) => v.catalogId === 'building-myhouse')!;
      return o && doorOf(objectRect(o), o.rotation);
    };
    const door = doorOn(w.state);
    const file = exportJson(w.state);
    const restore = grow();
    try {
      const inspection = await preview(file);
      expect(doorOn(inspection.preview.state)).toEqual(door);
      expect(inspection.preview.state.objects.size).toBeLessThan(w.state.objects.size);
      expect(inspection.preview.report?.objects.map((a) => a.object.catalogId)).not.toContain('building-myhouse');
    } finally {
      restore();
    }
  });

  for (const down of [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 }]) {
    spec('FILE-35', `opens a map file whose upper ramp grew onto the ramp below, facing ${down.x},${down.y}, with one of them on its cliff and only the other set aside`, async () => {
      const w = rampStaircase(down);
      const ramps = (state: GridState) => [...state.objects.values()].filter((o) => o.catalogId === 'ramp-teak-stair');
      const cliff = (o: { position: MacroCoord; rotation: Rotation; catalogId: string }) => {
        const r = objectRect(o), { spanAxis, highAtStart } = rampOrientation(o.rotation);
        return spanAxis === 'y' ? (highAtStart ? r.y : r.y + r.h) : (highAtStart ? r.x : r.x + r.w);
      };
      const cliffs = new Map(ramps(w.state).map((o) => [o.elevation, cliff(o)]));
      const file = exportJson(w.state);
      const item = getCatalogItem('ramp-teak-stair')!;
      __setCatalogItem({ ...item, height: item.height + 1 });
      try {
        const inspection = await preview(file);
        const standing = ramps(inspection.preview.state);
        expect(standing).toHaveLength(1);
        expect(cliff(standing[0]!)).toBe(cliffs.get(standing[0]!.elevation));
        expect(inspection.preview.report?.objects.map((a) => a.object.elevation)).toEqual([3 - standing[0]!.elevation!]);
      } finally {
        __setCatalogItem(item);
      }
    });
  }

  for (const rotation of [0, 90, 180, 270] as const) {
    spec('FILE-35', `opens a map file written before the Omni-Gallery lost a row, turned ${rotation} degrees, centred where it stood`, async () => {
      const pavilion = getCatalogItem('facility-pavilion')!;
      __setCatalogItem({ ...pavilion, width: 6, height: 5 });
      let file: string, before: ReturnType<typeof objectRect>;
      try {
        const w = builtMap();
        const at = w.openGround(9, 9);
        const placed = w.place(pavilion.id, at.x + 2, at.y + 2, { rotation });
        if (!placed.ok) throw new Error(`the Omni-Gallery was refused: ${placed.refusedBy.join(', ')}`);
        before = objectRect(w.state.objects.get(placed.id!)!);
        file = exportJson(w.state);
      } finally {
        __setCatalogItem(pavilion);
      }
      const { preview: opened } = await preview(file);
      expect(opened.report?.objects ?? []).toEqual([]);
      const o = [...opened.state.objects.values()].find((v) => v.catalogId === pavilion.id)!;
      const now = objectRect(o);
      expect([now.w, now.h]).toEqual(rotation % 180 === 0 ? [pavilion.width, pavilion.height] : [pavilion.height, pavilion.width]);
      expect(Math.abs(now.x + now.w / 2 - (before.x + before.w / 2))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(now.y + now.h / 2 - (before.y + before.h / 2))).toBeLessThanOrEqual(0.5);
    });
  }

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

  spec('FILE-10', 'opens a map file without its undo history when a house that grew since takes off what stood beside it', async () => {
    const { w, grow } = houseInGems();
    const file = exportJson(w.state, ['annotations', 'history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    const restore = grow();
    try {
      const { deps, installed } = installInto();
      const outcome = (await preview(file)).commit(deps);
      if (outcome.status !== 'imported') throw new Error(outcome.status);
      expect(installed.state!.objects.size).toBeLessThan(w.state.objects.size);
      expect(outcome.warnings.map((x) => x.kind)).toContain('landmark-cleared');
      expect(outcome.warnings).toContainEqual({ kind: 'dropped-section', section: 'history' });
      expect(installed.executor!.canUndo()).toBe(false);
    } finally {
      restore();
    }
  });

  spec('PLAN-29', 'opens a map file and a share code written while saplings stood against a house with the house where it stood and only those saplings set aside, each moved a cell away', async () => {
    const { w, house, clear } = saplingsByHouse();
    const file = exportJson(w.state, ['annotations', 'history'], { history: { entries: w.sandbox.executor.getUndoEntries(), depth: 'all' } });
    const code = await shareCode(w.state);
    const inspection = await preview(file);
    expect(inspection.preview.report?.objects.map((a) => a.object.catalogId)).toEqual(['tree-apple-sapling', 'tree-apple-sapling']);
    expect(saplingsStandClear(openSave(file, w.state.template), house, clear)).toBe(true);
    const { deps, installed } = installInto();
    const outcome = inspection.commit(deps);
    if (outcome.status !== 'imported') throw new Error(outcome.status);
    expect(outcome.warnings).toContainEqual({ kind: 'dropped-section', section: 'history' });
    expect(installed.executor!.canUndo()).toBe(false);
    const shared = await importCode(code);
    if (!shared.ok) throw new Error(shared.error.code);
    if (shared.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(setAside(shared.cleared)).toEqual(['tree-apple-sapling', 'tree-apple-sapling']);
    expect(saplingsStandClear(repaired(shared.state, shared.cleared), house, clear)).toBe(true);
  });

  spec('FILE-11', 'refuses a map file written by a newer version, asking the user to update', async () => {
    const file = JSON.parse(exportJson(builtMap().state)) as { version: number };
    file.version = CURRENT_VERSION + 1;
    const outcome = await inspect(JSON.stringify(file));
    expect(outcome).toEqual({ status: 'failed', code: 'future-version', source: 'json' });
    if (outcome.status !== 'failed') return;
    expect(importToasts(outcome)).toEqual([{ text: translateFor('en', 'import.fail_future'), tone: 'error' }]);
    expect(translateFor('en', 'import.fail_future')).toMatch(/reload the page/i);
  });

  spec('FILE-11', 'opens a map file holding items this version does not know without them, saying how many were left out', async () => {
    const w = builtMap();
    const file = JSON.parse(exportJson(w.state, [])) as { objects: { id: string; catalogId: string; x: number }[] };
    const [first] = file.objects;
    file.objects.push({ ...first!, id: 'later-1', catalogId: 'an-item-a-later-release-adds' }, { ...first!, id: 'later-2', catalogId: 'an-item-a-later-release-adds', x: first!.x + 2 });
    const inspection = await preview(JSON.stringify(file));
    expect(seen(inspection.preview.state)).toBe(seen(w.state));
    const outcome = inspection.commit(installInto().deps);
    expect(importToasts(outcome)).toContainEqual({ text: translateFor('en', 'import.warn_unknown_items', { n: 2 }), tone: 'error' });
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
    if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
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
    if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect([...result.state.objects.values()].filter((o) => o.catalogId === 'other-medium-trading-rack')).toHaveLength(2);
    expect(seen(result.state)).toBe(before);
  });

  spec('FILE-14', 'opens the small trading rack the shelf offers as itself, beside an older one read as the medium', async () => {
    const w = builtMap();
    const at = w.openGround(4, 3);
    const placed = [w.place('other-small-trading-rack', at.x + 1, at.y + 1, { rotation: 90 }), w.place('other-medium-trading-rack', at.x + 3, at.y + 1)];
    if (!placed.every((p) => p.ok)) throw new Error('a rack was refused');
    const [small, older] = placed.map((p) => p.id!);
    const before = seen(w.state);
    const file = JSON.parse(exportJson(w.state, []).replaceAll('"other-medium-trading-rack"', '"building-stall"')) as { manifest: { integrity?: string } };
    delete file.manifest.integrity;
    const { preview: opened } = await preview(JSON.stringify(file));
    expect(opened.report?.objects ?? []).toEqual([]);
    expect(opened.state.objects.get(small!)?.catalogId).toBe('other-small-trading-rack');
    expect(opened.state.objects.get(older!)?.catalogId).toBe('other-medium-trading-rack');
    expect(seen(opened.state)).toBe(before);

    w.state.objects.get(older!)!.catalogId = 'building-stall';
    const result = await importCode(await shareCode(w.state));
    if (!result.ok) throw new Error(result.error.code);
    if (result.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect([...result.state.objects.values()].map((o) => o.catalogId).filter((id) => id.endsWith('trading-rack')).sort())
      .toEqual(['other-medium-trading-rack', 'other-small-trading-rack']);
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
