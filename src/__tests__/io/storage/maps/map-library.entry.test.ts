// A page's memory of a map's entry against the record another page wrote since.
import { beforeEach, describe, expect, it } from 'vitest';
import { createMapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { storedSave, workingMap } from '../../../_support/stored-maps';

let backend: MapBackend;
let clock = 1000;
const page = () => createMapLibrary(backend, { now: () => clock });
const save = (title: string): [string, ReturnType<typeof mapFacts>] => {
  const state = workingMap(title);
  return [storedSave(state), mapFacts(state)];
};
const storedEntry = async (id: string): Promise<{ title: string; changedAt: number }> =>
  (await backend.entries()).find(([key]) => key === id)![1] as { title: string; changedAt: number };

beforeEach(() => {
  backend = memoryMapBackend();
  clock = 1000;
});

describe('an entry a page remembers and the save another page stored since', () => {
  it('a map read whole comes with the entry stored beside its save, not one listed earlier', async () => {
    const first = page();
    const { id } = await first.create(...save('As first saved'));
    // The second page lists the maps, as the paused tab's Edit here does before it asks for the map.
    const second = page();
    await second.list();
    // The first page stores what it still owed as it lets the map go.
    clock = 2000;
    await first.write(id, ...save('As let go'));
    const read = await second.read(id);
    if (typeof read === 'string') throw new Error(read);
    expect(read.opened.state.notes?.title).toBe('As let go');
    expect({ title: read.entry.title, changedAt: read.entry.changedAt }, 'the entry read with that save').toEqual({ title: 'As let go', changedAt: 2000 });
  });

  it('a picture drawn after such a read does not put the earlier entry back beside the later save', async () => {
    // FILE-54: the card says when the map was last saved; a small picture is a write of the entry alone.
    const first = page();
    const { id } = await first.create(...save('As first saved'));
    const second = page();
    await second.list();
    clock = 2000;
    await first.write(id, ...save('As let go'));
    await second.read(id);
    // `editor/session/map-thumb.ts` draws for the entry the page holds.
    clock = 5000;
    await second.setThumb(id, 'data:image/jpeg;base64,AAAA', second.entry(id)!.changedAt);
    expect(await storedEntry(id), 'the entry stored beside the save of 2000').toMatchObject({ title: 'As let go', changedAt: 2000 });
  });

  it('a copy made just after another page saved the map says what its own save holds', async () => {
    const first = page();
    const { id } = await first.create(...save('Before'));
    const second = page();
    await second.list();
    clock = 2000;
    await first.write(id, ...save('After'));
    const copy = (await second.duplicate(id))!;
    expect((await storedEntry(copy)).title, 'the copy\'s entry beside a save titled After').toBe('After');
  });
});
