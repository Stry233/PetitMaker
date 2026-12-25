import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { adoptOldSlot } from '../../../../io/storage/maps/old-slot';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, oneMapBackend, type MapBackend, type MapWrite } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { readRestorableAutosave } from '../../../../io/storage/autosave';
import { serialize } from '../../../../io/save/json-codec';
import { encodeHistory } from '../../../../io/save/sections/history-codec';
import { PREFS } from '../../../../platform/storage/prefs';
import { DEFAULT_MAP } from '../../../../config/maps';
import { createGridState } from '../../../../core/model/planet/template';
import { storedSave, withUndoSteps, workingMap } from '../../../_support/stored-maps';

const SLOT = PREFS.autosave.key;
const SLOT_HISTORY = PREFS.autosaveHistory.key;

function library(fault: (id: string) => Exclude<MapWrite, 'stored'> | null = () => null): { maps: MapLibrary; backend: MapBackend } {
  const backend = memoryMapBackend(fault);
  return { maps: createMapLibrary(backend, { now: () => 5000 }), backend };
}

beforeEach(() => localStorage.clear());

describe('adopting the autosave slot of earlier releases', () => {
  it('answers none and stores nothing while the browser holds no saved map', async () => {
    const { maps } = library();
    expect(await adoptOldSlot(maps)).toBe('none');
    expect(await maps.list()).toEqual([]);
  });

  it('makes the saved map the first record, with the text the slot held and the facts read from it', async () => {
    const { maps } = library();
    const state = workingMap('Harbour town');
    const save = storedSave(state, withUndoSteps(state, 4));
    localStorage.setItem(SLOT, save);
    expect(await adoptOldSlot(maps)).toBe('adopted');
    const listed = await maps.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ ...mapFacts(state), title: 'Harbour town' });
    expect(await maps.rawText(listed[0]!.id)).toBe(save);
    const read = await maps.read(listed[0]!.id);
    if (typeof read === 'string') throw new Error(read);
    expect(read.opened.history).toHaveLength(readStoredSave(save)!.history!.length);
    expect(localStorage.getItem(SLOT)).toBeNull();
  });

  it('removes the slot only once the record is stored', async () => {
    const backend = memoryMapBackend();
    const slotAtPut: (string | null)[] = [];
    const maps = createMapLibrary({
      ...backend,
      put: (id, entry, save, guard, carry) => { slotAtPut.push(localStorage.getItem(SLOT)); return backend.put(id, entry, save, guard, carry); },
    });
    const save = storedSave(workingMap());
    localStorage.setItem(SLOT, save);
    await adoptOldSlot(maps);
    expect(slotAtPut).toEqual([save]);
    expect(localStorage.getItem(SLOT)).toBeNull();
  });

  it('leaves the slot where it is when the record cannot be stored', async () => {
    const { maps } = library(() => 'full');
    const save = storedSave(workingMap());
    localStorage.setItem(SLOT, save);
    expect(await adoptOldSlot(maps)).toBe('failed');
    expect(localStorage.getItem(SLOT)).toBe(save);
    expect(await maps.list()).toEqual([]);
  });

  it('makes no second record of a slot it already took in, however the first has changed since', async () => {
    const { maps } = library();
    const save = storedSave(workingMap('Taken in'));
    localStorage.setItem(SLOT, save);
    expect(await adoptOldSlot(maps)).toBe('adopted');
    // The page was closed after the record was stored and before the slot was removed.
    localStorage.setItem(SLOT, save);
    expect(await adoptOldSlot(maps)).toBe('already');
    expect(await maps.list()).toHaveLength(1);
    expect(localStorage.getItem(SLOT)).toBeNull();

    const { id } = (await maps.list())[0]!;
    await maps.read(id);
    const edited = workingMap('Edited since');
    await maps.write(id, storedSave(edited), mapFacts(edited));
    localStorage.setItem(SLOT, save);
    expect(await adoptOldSlot(maps)).toBe('already');
    expect((await maps.list()).map((e) => e.title)).toEqual(['Edited since']);
    expect(localStorage.getItem(SLOT)).toBeNull();
  });

  it('takes a slot found again with another map in as another record', async () => {
    const { maps } = library();
    localStorage.setItem(SLOT, storedSave(workingMap('First')));
    await adoptOldSlot(maps);
    // A tab still running an earlier release wrote the slot again.
    localStorage.setItem(SLOT, storedSave(workingMap('Second')));
    expect(await adoptOldSlot(maps)).toBe('adopted');
    expect((await maps.list()).map((e) => e.title).sort()).toEqual(['First', 'Second']);
  });

  it('keeps the undo steps an earlier release stored under their own key', async () => {
    const { maps } = library();
    const state = workingMap();
    const executor = withUndoSteps(state, 5);
    localStorage.setItem(SLOT, serialize(state));
    localStorage.setItem(SLOT_HISTORY, JSON.stringify(encodeHistory([...executor.getUndoEntries()], 60)));
    expect(await adoptOldSlot(maps)).toBe('adopted');
    const read = await maps.read((await maps.list())[0]!.id);
    if (typeof read === 'string') throw new Error(read);
    expect(read.opened.history).toHaveLength(executor.historyDepth());
    expect(localStorage.getItem(SLOT)).toBeNull();
    expect(localStorage.getItem(SLOT_HISTORY)).toBeNull();
  });

  it('keeps a slot this build cannot read as an unreadable record holding its text', async () => {
    const { maps } = library();
    const text = JSON.stringify({ version: 99, templateId: 'hexia', cells: 'written by a later version', objects: [] });
    localStorage.setItem(SLOT, text);
    expect(await adoptOldSlot(maps)).toBe('adopted');
    const listed = await maps.list();
    expect(listed).toEqual([expect.objectContaining({ unreadable: true })]);
    expect(await maps.read(listed[0]!.id)).toBe('unreadable');
    expect(await maps.rawText(listed[0]!.id)).toBe(text);
    expect(localStorage.getItem(SLOT)).toBeNull();
    // Found again, it is the same text and makes no second record.
    localStorage.setItem(SLOT, text);
    expect(await adoptOldSlot(maps)).toBe('already');
    expect(await maps.list()).toHaveLength(1);
  });

  it('drops a slot holding a fresh map with nothing to undo, which no release offered to resume', async () => {
    const { maps } = library();
    localStorage.setItem(SLOT, serialize(createGridState(DEFAULT_MAP)));
    expect(readRestorableAutosave()).toBeNull();
    expect(await adoptOldSlot(maps)).toBe('none');
    expect(await maps.list()).toEqual([]);
    expect(localStorage.getItem(SLOT)).toBeNull();
  });

  it('takes the assistant session stored beside the slot in with its map', async () => {
    const { maps } = library();
    localStorage.setItem(SLOT, storedSave(workingMap()));
    localStorage.setItem(PREFS.agentLogV3.key, '{"v":3,"events":[]}');
    localStorage.setItem(PREFS.agentMarksV3.key, '{"v":3,"cleared":[4]}');
    expect(await adoptOldSlot(maps)).toBe('adopted');
    const { id } = (await maps.list())[0]!;
    expect(await maps.attachment(id, 'assistant-log')).toBe('{"v":3,"events":[]}');
    expect(await maps.attachment(id, 'assistant-marks')).toBe('{"v":3,"cleared":[4]}');
    expect(localStorage.getItem(PREFS.agentLogV3.key)).toBeNull();
    expect(localStorage.getItem(PREFS.agentMarksV3.key)).toBeNull();
  });

  it('keeps the slot and the session beside it while the record could not take the session, and takes it in at a later start', async () => {
    const backend = memoryMapBackend();
    let room = false;
    const maps = createMapLibrary({ ...backend, setAttachment: (id, name, value, guard) => (room ? backend.setAttachment(id, name, value, guard) : 'full') }, { now: () => 5000 });
    const save = storedSave(workingMap('With a conversation'));
    localStorage.setItem(SLOT, save);
    localStorage.setItem(PREFS.agentLogV3.key, 'the conversation');
    expect(await adoptOldSlot(maps)).toBe('adopted');
    const [entry] = await maps.list();
    expect(await maps.attachment(entry!.id, 'assistant-log')).toBeNull();
    expect(localStorage.getItem(PREFS.agentLogV3.key), 'the session is still where the earlier release kept it').toBe('the conversation');
    expect(localStorage.getItem(SLOT)).toBe(save);

    room = true;
    expect(await adoptOldSlot(maps)).toBe('already');
    expect(await maps.list()).toHaveLength(1);
    expect(await maps.attachment(entry!.id, 'assistant-log')).toBe('the conversation');
    expect(localStorage.getItem(PREFS.agentLogV3.key)).toBeNull();
    expect(localStorage.getItem(SLOT)).toBeNull();
  });

  it('leaves the slot alone where the browser keeps its one map there', async () => {
    const save = storedSave(workingMap());
    localStorage.setItem(SLOT, save);
    expect(await adoptOldSlot(createMapLibrary(oneMapBackend))).toBe('none');
    expect(localStorage.getItem(SLOT)).toBe(save);
  });
});

describe('the autosaves earlier releases stored', () => {
  const ROOT = join(__dirname, '..', '..', '..', 'fixtures', 'compat');
  const releases = readdirSync(ROOT).filter((d) => existsSync(join(ROOT, d, 'manifest.json'))).sort();
  /** One case of each stored form a release wrote: plain text with undo steps, the compressed
   *  envelope, a custom planet's map, and a fresh map no release offered to resume. */
  const FORMS = ['edge-objects', 'assistant', 'custom-drawn-manual', 'hexia-empty'];
  const stored = releases.flatMap((release) => FORMS.map((form) => ({ release, form, path: join(ROOT, release, `${form}.autosave.json.gz`) })))
    .filter(({ path }) => existsSync(path));

  it('covers every release the corpus holds', () => {
    expect(releases.length).toBeGreaterThan(0);
    expect(new Set(stored.map((s) => s.release))).toEqual(new Set(releases));
  });

  it.each(stored)('$release $form becomes a record holding the slot\'s text, with the facts of the map the slot offered', async ({ path }) => {
    const record = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as { map: string; history?: string | null };
    localStorage.setItem(SLOT, record.map);
    if (record.history) localStorage.setItem(SLOT_HISTORY, record.history);
    const offered = readRestorableAutosave();
    const { maps } = library();
    const how = await adoptOldSlot(maps);
    expect(localStorage.getItem(SLOT)).toBeNull();
    if (!offered) {
      expect(how).toBe('none');
      expect(await maps.list()).toEqual([]);
      return;
    }
    expect(how).toBe('adopted');
    const listed = await maps.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.unreadable).toBeUndefined();
    expect(listed[0]).toMatchObject(mapFacts(offered.state));
    // A release that stored the undo steps apart is the one form whose text is rewritten, to hold them.
    if (!record.history) expect(await maps.rawText(listed[0]!.id)).toBe(record.map);
  });
});
