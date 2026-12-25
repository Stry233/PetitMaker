import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseMapBackend, memoryMapBackend, oneMapBackend, ONE_MAP_ID, PROOF_MS, provedMapBackend, type MapBackend,
} from '../../../../io/storage/maps/map-backend';
import { admitMapEntry } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { serialize } from '../../../../io/save/json-codec';
import { encodeHistory } from '../../../../io/save/sections/history-codec';
import { PREFS } from '../../../../platform/storage/prefs';
import { DEFAULT_MAP } from '../../../../config/maps';
import { entryAt as entryOf, withUndoSteps, workingMap } from '../../../_support/stored-maps';

beforeEach(() => localStorage.clear());

describe('the memory map backend', () => {
  it('answers the entry and the save text a put stored, under the id it stored them at', async () => {
    const backend = memoryMapBackend();
    const state = workingMap();
    const save = serialize(state);
    expect(await backend.put('a', entryOf(state, 10), save)).toBe('stored');
    expect(await backend.entries()).toEqual([['a', entryOf(state, 10)]]);
    expect(await backend.save('a')).toBe(save);
    expect(await backend.save('missing')).toBeNull();
  });

  it('keeps the earlier entry and save text whole when a put is refused', async () => {
    let full = false;
    const backend = memoryMapBackend(() => (full ? 'full' : null));
    const first = workingMap('First');
    const firstSave = serialize(first);
    await backend.put('a', entryOf(first, 10), firstSave);
    full = true;
    const second = workingMap('Second');
    expect(await backend.put('a', entryOf(second, 20), serialize(second))).toBe('full');
    expect(await backend.entries()).toEqual([['a', entryOf(first, 10)]]);
    expect(await backend.save('a')).toBe(firstSave);
  });

  it('removes a record with everything kept with it, and leaves the other records', async () => {
    const backend = memoryMapBackend();
    const state = workingMap();
    await backend.put('a', entryOf(state, 10), serialize(state));
    await backend.put('b', entryOf(state, 20), serialize(state));
    await backend.setAttachment('a', 'assistant-log', 'log of a');
    await backend.setAttachment('b', 'assistant-log', 'log of b');
    await backend.remove('a');
    expect((await backend.entries()).map(([id]) => id)).toEqual(['b']);
    expect(await backend.save('a')).toBeNull();
    expect(await backend.attachment('a', 'assistant-log')).toBeNull();
    expect(await backend.attachment('b', 'assistant-log')).toBe('log of b');
  });

  it('changes an entry without touching its save text', async () => {
    const backend = memoryMapBackend();
    const state = workingMap();
    const save = serialize(state);
    await backend.put('a', entryOf(state, 10), save);
    await backend.putEntry('a', { ...entryOf(state, 10), title: 'Renamed' });
    expect(admitMapEntry('a', (await backend.entries())[0]![1])?.title).toBe('Renamed');
    expect(await backend.save('a')).toBe(save);
  });
});

describe('the one-map backend', () => {
  it('lists nothing while the browser holds no saved map', async () => {
    expect(await oneMapBackend.entries()).toEqual([]);
    expect(await oneMapBackend.save(ONE_MAP_ID)).toBeNull();
  });

  it('lists the saved map of the autosave slot as its one record, with the facts read from its text', async () => {
    const state = workingMap('Harbour town');
    const save = serialize(state);
    localStorage.setItem(PREFS.autosave.key, save);
    const entries = await oneMapBackend.entries();
    expect(entries).toHaveLength(1);
    const entry = admitMapEntry(entries[0]![0], entries[0]![1]);
    expect(entry).toMatchObject({ id: ONE_MAP_ID, title: 'Harbour town', templateId: DEFAULT_MAP.id, terrainCells: 1, objects: 0 });
    expect(await oneMapBackend.save(ONE_MAP_ID)).toBe(save);
  });

  it('reads the undo steps an earlier release stored under their own key as part of the save', async () => {
    const state = workingMap();
    const executor = withUndoSteps(state, 3);
    localStorage.setItem(PREFS.autosave.key, serialize(state));
    localStorage.setItem(PREFS.autosaveHistory.key, JSON.stringify(encodeHistory(executor.getUndoEntries(), 60)));
    const text = await oneMapBackend.save(ONE_MAP_ID);
    expect(readStoredSave(text!)?.history).toHaveLength(executor.historyDepth());
  });

  it('stores a put in the slot before the call returns, and holds one map at a time', async () => {
    const first = workingMap('First');
    const firstSave = serialize(first);
    expect(oneMapBackend.put(ONE_MAP_ID, entryOf(first, 10), firstSave)).toBe('stored');
    expect(localStorage.getItem(PREFS.autosave.key)).toBe(firstSave);
    const second = workingMap('Second');
    expect(oneMapBackend.put(ONE_MAP_ID, entryOf(second, 20), serialize(second))).toBe('stored');
    expect(await oneMapBackend.entries()).toHaveLength(1);
    expect(admitMapEntry(ONE_MAP_ID, (await oneMapBackend.entries())[0]![1])?.title).toBe('Second');
  });

  it('keeps what goes with the map under the keys the assistant already used, and removes it with the map', async () => {
    const state = workingMap();
    oneMapBackend.put(ONE_MAP_ID, entryOf(state, 10), serialize(state));
    expect(oneMapBackend.setAttachment(ONE_MAP_ID, 'assistant-log', '{"v":3,"events":[]}')).toBe('stored');
    expect(localStorage.getItem(PREFS.agentLogV3.key)).toBe('{"v":3,"events":[]}');
    expect(oneMapBackend.attachment(ONE_MAP_ID, 'assistant-log')).toBe('{"v":3,"events":[]}');
    await oneMapBackend.remove(ONE_MAP_ID);
    expect(localStorage.getItem(PREFS.autosave.key)).toBeNull();
    expect(localStorage.getItem(PREFS.agentLogV3.key)).toBeNull();
    expect(await oneMapBackend.entries()).toEqual([]);
  });
});

describe('the backend a page is given', () => {
  it('is the one-map backend where the browser has no IndexedDB or no Web Locks', () => {
    expect(typeof indexedDB).toBe('undefined');
    expect(chooseMapBackend().kind).toBe('one');
  });
});

describe('the backend a page keeps its maps in, proved by a round trip', () => {
  const works = async (): Promise<boolean> => true;
  const never = (): Promise<boolean> => new Promise<boolean>(() => {});
  afterEach(() => vi.useRealTimers());

  it('is the records\' where a write read back and a lock taken both answer', async () => {
    expect((await provedMapBackend(memoryMapBackend(), { store: works, locks: works })).kind).toBe('many');
  });

  it('is the one slot where the database is there and fails, though local storage works', async () => {
    const failing = async (): Promise<boolean> => { throw new Error('the database could not be opened'); };
    expect(await provedMapBackend(memoryMapBackend(), { store: failing, locks: works })).toBe(oneMapBackend);
    expect(await provedMapBackend(memoryMapBackend(), { store: async () => false, locks: works })).toBe(oneMapBackend);
  });

  it('is the one slot where the locks are there and refuse', async () => {
    const refusing = async (): Promise<boolean> => { throw new DOMException('refused', 'SecurityError'); };
    expect(await provedMapBackend(memoryMapBackend(), { store: works, locks: refusing })).toBe(oneMapBackend);
  });

  it('is the one slot once an open that never answers has had its time, and never waits for it longer', async () => {
    vi.useFakeTimers();
    let chosen: MapBackend | null = null;
    void provedMapBackend(memoryMapBackend(), { store: never, locks: works }).then((backend) => { chosen = backend; });
    await vi.advanceTimersByTimeAsync(PROOF_MS - 1);
    expect(chosen).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(chosen).toBe(oneMapBackend);
  });

  it('asks nothing of a browser that keeps one map anyway', async () => {
    const asked = vi.fn(works);
    expect(await provedMapBackend(oneMapBackend, { store: asked, locks: asked })).toBe(oneMapBackend);
    expect(asked).not.toHaveBeenCalled();
  });
});
