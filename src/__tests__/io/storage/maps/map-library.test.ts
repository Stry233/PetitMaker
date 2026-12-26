import { beforeEach, describe, expect, it } from 'vitest';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, oneMapBackend, type MapBackend, type MapWrite } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { captureImageAttribution } from '../../../../io/save/sections/image-attribution';
import { PREFS } from '../../../../platform/storage/prefs';
import { DEFAULT_MAP } from '../../../../config/maps';
import type { GridState } from '../../../../core/model/types';
import { storedSave, withUndoSteps, workingMap } from '../../../_support/stored-maps';

/** A library over a memory backend whose clock the test moves, with the backend it stands on. */
function library(fault: (id: string) => Exclude<MapWrite, 'stored'> | null = () => null): { maps: MapLibrary; backend: MapBackend; clock: { at: number } } {
  const backend = memoryMapBackend(fault);
  const clock = { at: 1000 };
  return { maps: createMapLibrary(backend, { now: () => clock.at }), backend, clock };
}

/** Stores `state` as a new record and answers its id and save text. */
async function keep(maps: MapLibrary, state: GridState): Promise<{ id: string; save: string }> {
  const save = storedSave(state);
  const made = await maps.create(save, mapFacts(state));
  expect(made.how).toBe('stored');
  return { id: made.id, save };
}

const title = (save: string): string | undefined => readStoredSave(save)?.state.notes?.title;

beforeEach(() => localStorage.clear());

describe('the map library', () => {
  it('lists a stored map with its facts and reads back the text it was given', async () => {
    const { maps } = library();
    const state = workingMap('Harbour town');
    const { id, save } = await keep(maps, state);
    expect(await maps.list()).toEqual([{
      id, title: 'Harbour town', templateId: DEFAULT_MAP.id, planetName: null, objects: 0, terrainCells: 1, createdAt: 1000, changedAt: 1000,
      // The record's stamp: no tab has taken it, and one save is stored, by the page that made the map.
      bind: 0, seq: 1, by: 0,
    }]);
    const read = await maps.read(id);
    if (typeof read === 'string') throw new Error(read);
    expect(read.save).toBe(save);
    expect(read.opened.state.notes?.title).toBe('Harbour town');
  });

  // A start reads a stored map to offer it and its resume reads the record again under the map's lock:
  // parsing the same text twice doubled what a large map allocates on the way back.
  it('answers a read with what an earlier read made of the same text, and reads a changed text anew', async () => {
    const { maps, clock } = library();
    const state = workingMap('Harbour town');
    const { id } = await keep(maps, state);
    const first = await maps.read(id);
    if (typeof first === 'string') throw new Error(first);

    const again = await maps.read(id, first);
    if (typeof again === 'string') throw new Error(again);
    expect(again.opened, 'the same text is not read into a second map').toBe(first.opened);
    expect(again.save).toBe(first.save);

    clock.at = 2000;
    expect(await maps.write(id, storedSave(workingMap('Harbour town, grown')), mapFacts(state))).toBe('stored');
    const later = await maps.read(id, first);
    if (typeof later === 'string') throw new Error(later);
    expect(later.opened, 'what is stored now, never what an earlier read made').not.toBe(first.opened);
    expect(later.opened.state.notes?.title).toBe('Harbour town, grown');
  });

  it('keeps a map\'s small picture in its entry, through later saves, with the save it shows', async () => {
    const { maps, clock } = library();
    const state = workingMap('Harbour town');
    const { id, save } = await keep(maps, state);
    const picture = 'data:image/jpeg;base64,AAAA';
    expect(await maps.setThumb(id, picture, 1000)).toBe('stored');
    expect((await maps.list())[0]).toMatchObject({ thumb: picture, thumbAt: 1000, changedAt: 1000 });
    expect((await maps.read(id) as { save: string }).save, 'the save text stands').toBe(save);

    clock.at = 2000;
    expect(await maps.write(id, storedSave(workingMap('Harbour town, grown')), mapFacts(state))).toBe('stored');
    expect((await maps.list())[0], 'the picture stands, marked as one of an earlier save').toMatchObject({ thumb: picture, thumbAt: 1000, changedAt: 2000 });
    expect(await maps.setThumb(id, 'data:image/jpeg;base64,BBBB', 1000), 'a picture of a save the record no longer holds').toBe('refused');
    expect(await maps.setThumb(id, `data:image/jpeg;base64,${'A'.repeat(400_000)}`, 2000), 'a picture past what an entry admits').toBe('refused');
    expect((await maps.list())[0]).toMatchObject({ thumb: picture, thumbAt: 1000 });
  });

  it('carries a map\'s picture to its copy and through a new title, as the picture of what they show', async () => {
    const { maps, clock } = library();
    const { id } = await keep(maps, workingMap('Harbour town'));
    const picture = 'data:image/jpeg;base64,AAAA';
    await maps.setThumb(id, picture, 1000);
    clock.at = 2000;
    const copy = (await maps.duplicate(id))!;
    clock.at = 3000;
    expect(await maps.rename(id, 'Lakeside')).toBe(true);
    const listed = Object.fromEntries((await maps.list()).map((entry) => [entry.id, entry]));
    expect(listed[copy]).toMatchObject({ thumb: picture, thumbAt: 2000, changedAt: 2000 });
    // A new title is no edit of the map: it keeps its time, and the picture is still of the save it holds.
    expect(listed[id]).toMatchObject({ thumb: picture, thumbAt: 1000, changedAt: 1000 });
  });

  it('lists the most recently changed map first and keeps when a map was made', async () => {
    const { maps, clock } = library();
    const first = await keep(maps, workingMap('First'));
    clock.at = 2000;
    const second = await keep(maps, workingMap('Second'));
    expect((await maps.list()).map((e) => e.id)).toEqual([second.id, first.id]);
    clock.at = 3000;
    const edited = workingMap('First, edited');
    expect(await maps.write(first.id, storedSave(edited), mapFacts(edited))).toBe('stored');
    const listed = await maps.list();
    expect(listed.map((e) => e.title)).toEqual(['First, edited', 'Second']);
    expect(listed[0]).toMatchObject({ createdAt: 1000, changedAt: 3000 });
  });

  it('says a map is missing when no record holds its id, and removes a missing one without a word', async () => {
    const { maps } = library();
    expect(await maps.read('nothing')).toBe('missing');
    expect(await maps.rawText('nothing')).toBeNull();
    await expect(maps.remove('nothing')).resolves.toBeUndefined();
  });

  it('rejects when its records cannot be read, and never lists them as none', async () => {
    const backend = memoryMapBackend();
    const maps = createMapLibrary({ ...backend, entries: () => Promise.reject(new Error('the store cannot be read')) });
    await expect(maps.list()).rejects.toThrow('the store cannot be read');
  });

  it('keeps the earlier record whole when storage refuses a write, and says how it was refused', async () => {
    let full = false;
    const { maps } = library(() => (full ? 'full' : null));
    const { id, save } = await keep(maps, workingMap('Kept'));
    full = true;
    const edited = workingMap('Edited');
    expect(await maps.write(id, storedSave(edited), mapFacts(edited))).toBe('full');
    expect((await maps.list()).map((e) => e.title)).toEqual(['Kept']);
    expect(await maps.rawText(id)).toBe(save);
  });

  it('takes a journaled save the store could not be reached for apart from a refused one', async () => {
    let fault: Exclude<MapWrite, 'stored'> | null = null;
    const { maps } = library(() => fault);
    const { id } = await keep(maps, workingMap('Kept'));
    const edited = workingMap('Edited');
    // An open blocked past its deadline, a closed connection or a store a reset closed: nothing was refused.
    fault = 'unavailable';
    expect(await maps.restore(id, storedSave(edited), mapFacts(edited), 2000, { bind: 1, seq: 9 })).toBe('unreached');
    expect(await maps.restoreKept(id, 'assistant', 'kept', { bind: 1, seq: 9 })).toBe('unreached');
    fault = 'refused';
    expect(await maps.restore(id, storedSave(edited), mapFacts(edited), 2000, { bind: 1, seq: 9 })).toBe('refused');
    expect(await maps.restoreKept(id, 'assistant', 'kept', { bind: 1, seq: 9 })).toBe('refused');
    fault = 'full';
    expect(await maps.restore(id, storedSave(edited), mapFacts(edited), 2000, { bind: 1, seq: 9 })).toBe('full');
  });

  it('lands writes issued together in the order they were issued', async () => {
    const { maps } = library();
    const { id } = await keep(maps, workingMap('Zero'));
    const states = ['One', 'Two', 'Three'].map((name) => workingMap(name));
    await Promise.all(states.map((state) => maps.write(id, storedSave(state), mapFacts(state))));
    expect((await maps.list())[0]!.title).toBe('Three');
    expect(title((await maps.rawText(id))!)).toBe('Three');
  });

  it('refuses a write to a record this page neither made nor read', async () => {
    const { maps, backend } = library();
    const { id, save } = await keep(maps, workingMap('Mine'));
    const other = createMapLibrary(backend);
    const edited = workingMap('Written blind');
    expect(await other.write(id, storedSave(edited), mapFacts(edited))).toBe('refused');
    expect(await maps.rawText(id)).toBe(save);
    expect(typeof await other.read(id)).toBe('object');
    expect(await other.write(id, storedSave(edited), mapFacts(edited))).toBe('stored');
  });

  it('tells its listeners after each change that landed, and none for a refused write', async () => {
    let full = false;
    const { maps } = library(() => (full ? 'full' : null));
    let told = 0;
    const stop = maps.onChange(() => { told++; });
    const { id } = await keep(maps, workingMap());
    expect(told).toBe(1);
    full = true;
    await maps.write(id, storedSave(workingMap()), mapFacts(workingMap()));
    expect(told).toBe(1);
    full = false;
    await maps.remove(id);
    expect(told).toBe(2);
    stop();
    await keep(maps, workingMap());
    expect(told).toBe(2);
  });
});

describe('the size of a map\'s save', () => {
  it('is known for a map this page stored or read, and for no other', async () => {
    const { maps, backend } = library();
    const { id, save } = await keep(maps, workingMap('Harbour town'));
    expect(maps.saveChars(id)).toBe(save.length);
    const other = createMapLibrary(backend);
    expect(other.saveChars(id)).toBe(0);
    await other.read(id);
    expect(other.saveChars(id)).toBe(save.length);
    await other.remove(id);
    expect(other.saveChars(id)).toBe(0);
  });
});

describe('a record this build cannot read', () => {
  /** A library holding one good record and one whose save text is damaged, read once. */
  async function withDamagedText(): Promise<{ maps: MapLibrary; good: string; damaged: string; text: string }> {
    const { maps, backend } = library();
    const good = (await keep(maps, workingMap('Good'))).id;
    const damaged = (await keep(maps, workingMap('Damaged'))).id;
    const text = '{"version":3,"templateId":"hexia","cells":';
    const stored = (await backend.entries()).find(([id]) => id === damaged)![1];
    await backend.put(damaged, stored, text);
    return { maps: createMapLibrary(backend), good, damaged, text };
  }

  it('is listed and marked once its text was found unreadable, and is never opened', async () => {
    const { maps, good, damaged } = await withDamagedText();
    expect(await maps.read(damaged)).toBe('unreadable');
    const listed = await maps.list();
    expect(listed.find((e) => e.id === damaged)?.unreadable).toBe(true);
    expect(listed.find((e) => e.id === good)?.unreadable).toBeUndefined();
  });

  it('takes no write, no rename and no copy, and keeps its text as it was stored', async () => {
    const { maps, damaged, text } = await withDamagedText();
    const state = workingMap('Over it');
    expect(await maps.write(damaged, storedSave(state), mapFacts(state))).toBe('refused');
    expect(await maps.read(damaged)).toBe('unreadable');
    expect(await maps.write(damaged, storedSave(state), mapFacts(state))).toBe('refused');
    expect(await maps.rename(damaged, 'Renamed')).toBe(false);
    expect(await maps.duplicate(damaged)).toBeNull();
    expect(await maps.setAttachment(damaged, 'assistant-log', 'log')).toBe('refused');
    expect(await maps.rawText(damaged)).toBe(text);
    expect(await maps.list()).toHaveLength(2);
  });

  it('can be downloaded as its raw text and deleted', async () => {
    const { maps, good, damaged, text } = await withDamagedText();
    expect(await maps.rawText(damaged)).toBe(text);
    await maps.remove(damaged);
    expect((await maps.list()).map((e) => e.id)).toEqual([good]);
    expect(await maps.rawText(damaged)).toBeNull();
  });

  it('is listed and marked from the start when its entry is not one this build reads', async () => {
    const { maps, backend } = library();
    const { id, save } = await keep(maps, workingMap('Entry from another build'));
    await backend.putEntry(id, { format: 'something newer' });
    const later = createMapLibrary(backend);
    expect(await later.list()).toEqual([expect.objectContaining({ id, unreadable: true })]);
    expect(await later.read(id)).toBe('unreadable');
    expect(await later.rename(id, 'Renamed')).toBe(false);
    expect(await later.duplicate(id)).toBeNull();
    expect(await later.rawText(id)).toBe(save);
    expect((await backend.entries())[0]![1]).toEqual({ format: 'something newer' });
  });
});

describe('renaming and copying a stored map', () => {
  it('renames a map in its entry and in its save text, keeping the rest of the save', async () => {
    const { maps, clock } = library();
    const state = workingMap('Before');
    const save = storedSave(state, withUndoSteps(state, 3));
    const { id } = await maps.create(save, mapFacts(state));
    clock.at = 2000;
    expect(await maps.rename(id, '  After  ')).toBe(true);
    expect((await maps.list())[0]).toMatchObject({ title: 'After', createdAt: 1000, changedAt: 1000 });
    const read = await maps.read(id);
    if (typeof read === 'string') throw new Error(read);
    expect(read.opened.state.notes?.title).toBe('After');
    expect(read.opened.history).toHaveLength(readStoredSave(save)!.history!.length);
    expect(read.opened.state.cells).toEqual(readStoredSave(save)!.state.cells);
  });

  it('refuses to rename a map whose title an imported picture still holds', async () => {
    const { maps } = library();
    const state = workingMap('From a picture');
    state.imageAttribution = captureImageAttribution(state);
    const { id, save } = await keep(maps, state);
    expect(await maps.rename(id, 'Mine now')).toBe(false);
    expect(await maps.rawText(id)).toBe(save);
    expect((await maps.list())[0]!.title).toBe('From a picture');
  });

  it('copies a map under a new id with the same save text and nothing that was kept with the original', async () => {
    const { maps, clock } = library();
    const { id, save } = await keep(maps, workingMap('Original'));
    expect(await maps.setAttachment(id, 'assistant-log', 'the log')).toBe('stored');
    clock.at = 2000;
    const copy = await maps.duplicate(id);
    expect(copy).not.toBeNull();
    expect(copy).not.toBe(id);
    expect(await maps.rawText(copy!)).toBe(save);
    expect(await maps.attachment(copy!, 'assistant-log')).toBeNull();
    expect(await maps.attachment(id, 'assistant-log')).toBe('the log');
    expect((await maps.list()).map((e) => [e.id, e.title, e.createdAt])).toEqual([[copy, 'Original', 2000], [id, 'Original', 1000]]);
  });

  it('does not mark a copy as the find its original was taken in from', async () => {
    const { maps } = library();
    const { id } = await maps.adopt(storedSave(workingMap('From the old slot')), 'a'.repeat(64));
    const copy = await maps.duplicate(id);
    const listed = await maps.list();
    expect(listed.find((e) => e.id === id)?.source).toBe('a'.repeat(64));
    expect(listed.find((e) => e.id === copy)?.source).toBeUndefined();
  });

  it('gives a copy the title it is handed, in its entry and in its save text', async () => {
    const { maps } = library();
    const { id } = await keep(maps, workingMap('Original'));
    const copy = await maps.duplicate(id, 'Original 2');
    expect((await maps.list()).find((e) => e.id === copy)?.title).toBe('Original 2');
    expect(title((await maps.rawText(copy!))!)).toBe('Original 2');
    expect(title((await maps.rawText(id))!)).toBe('Original');
  });
});

describe('what is kept with a map', () => {
  it('is stored under its map and removed with it', async () => {
    const { maps } = library();
    const a = await keep(maps, workingMap('A'));
    const b = await keep(maps, workingMap('B'));
    await maps.setAttachment(a.id, 'assistant-log', 'log of a');
    await maps.setAttachment(b.id, 'assistant-log', 'log of b');
    expect(await maps.attachment(a.id, 'assistant-log')).toBe('log of a');
    await maps.remove(a.id);
    expect(await maps.attachment(a.id, 'assistant-log')).toBeNull();
    expect(await maps.attachment(b.id, 'assistant-log')).toBe('log of b');
    await maps.setAttachment(b.id, 'assistant-log', null);
    expect(await maps.attachment(b.id, 'assistant-log')).toBeNull();
  });

  it('is refused for an id no record is stored under', async () => {
    const { maps } = library();
    expect(await maps.setAttachment(maps.newId(), 'assistant-log', 'log')).toBe('refused');
  });
});

describe('the library over the one slot', () => {
  it('stores a write before the call returns and holds one map, which a new one replaces', async () => {
    const maps = createMapLibrary(oneMapBackend);
    expect(maps.kind).toBe('one');
    const first = workingMap('First');
    const save = storedSave(first);
    const id = maps.newId();
    expect(maps.write(id, save, mapFacts(first))).toBe('stored');
    expect(localStorage.getItem(PREFS.autosave.key)).toBe(save);
    const second = workingMap('Second');
    const made = await maps.create(storedSave(second), mapFacts(second));
    expect(made).toEqual({ id, how: 'stored' });
    expect((await maps.list()).map((e) => e.title)).toEqual(['Second']);
  });

  it('answers what is kept with the map before the call returns', () => {
    const maps = createMapLibrary(oneMapBackend);
    const state = workingMap();
    const id = maps.newId();
    maps.write(id, storedSave(state), mapFacts(state));
    expect(maps.setAttachment(id, 'assistant-log', 'the log')).toBe('stored');
    expect(maps.attachment(id, 'assistant-log')).toBe('the log');
  });
});

describe('a wipe of the library', () => {
  it('deletes every record and refuses the writes issued while it runs', async () => {
    const { maps, backend } = library();
    const { id } = await keep(maps, workingMap());
    const state = workingMap('Too late');
    const before = maps.write(id, storedSave(state), mapFacts(state));
    const wiped = maps.wipe();
    const during = maps.write(id, storedSave(state), mapFacts(state));
    expect(await wiped).toBe(true);
    expect(await before).toBe('stored');
    expect(await during).toBe('refused');
    expect(await backend.entries()).toEqual([]);
    expect(await maps.list()).toEqual([]);
  });

  it('answers that records are left when the backend does not confirm them deleted', async () => {
    const backend = memoryMapBackend();
    const maps = createMapLibrary({ ...backend, wipe: async () => 'unfinished' });
    expect(await maps.wipe()).toBe(false);
  });
});
