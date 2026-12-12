/** Deleting a database says how it ended, so a Local data reset knows whether the data is gone. */
import { afterEach, expect, it, vi } from 'vitest';
import { deleteBlueprintDb } from '../../../platform/storage/blueprint-db';
import { deleteFigureCache } from '../../../platform/storage/figure-cache';
import { deleteVault } from '../../../platform/storage/vault';

interface DeleteRequest {
  onsuccess: null | (() => void);
  onerror: null | (() => void);
  onblocked: null | (() => void);
}

/** An IndexedDB that hands each delete request to the test, which answers it as the browser would. */
function fakeIndexedDb() {
  const requests: DeleteRequest[] = [];
  const factory = {
    deleteDatabase: () => {
      const req: DeleteRequest = { onsuccess: null, onerror: null, onblocked: null };
      requests.push(req);
      return req;
    },
  };
  vi.stubGlobal('indexedDB', factory);
  /** The `n`th delete request, once the page has made it. */
  const request = async (n = 0): Promise<DeleteRequest> => {
    await vi.waitFor(() => expect(requests.length).toBeGreaterThan(n));
    return requests[n]!;
  };
  return { request };
}

const PAST_EVERY_DEADLINE_MS = 60_000;

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const DATABASES = [
  { database: 'the blueprint library', remove: deleteBlueprintDb },
  { database: 'the figure cache', remove: deleteFigureCache },
  { database: 'the key vault', remove: deleteVault },
];

it.each(DATABASES)('$database reports a deletion the browser completed', async ({ remove }) => {
  const { request } = fakeIndexedDb();
  const removal = remove();
  (await request()).onsuccess?.();
  expect(await removal).toBe('deleted');
});

it.each(DATABASES)('$database reports a deletion the browser refused', async ({ remove }) => {
  const { request } = fakeIndexedDb();
  const removal = remove();
  (await request()).onerror?.();
  expect(await removal).toBe('failed');
});

it('a deletion another tab blocks is reported deleted once that tab lets go', async () => {
  const { request } = fakeIndexedDb();
  const removal = deleteBlueprintDb();
  const req = await request();
  req.onblocked?.();
  let answered = false;
  void removal.then(() => { answered = true; });
  await Promise.resolve();
  expect(answered).toBe(false);
  req.onsuccess?.();
  expect(await removal).toBe('deleted');
});

it('a deletion still blocked at the deadline is reported unfinished, and asking again reports it once it completes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { request } = fakeIndexedDb();
  const removal = deleteBlueprintDb();
  const first = await request();
  first.onblocked?.();
  await vi.advanceTimersByTimeAsync(PAST_EVERY_DEADLINE_MS);
  expect(await removal).toBe('unfinished');
  const again = deleteBlueprintDb();
  const second = await request(1);
  first.onsuccess?.();
  second.onsuccess?.();
  expect(await again).toBe('deleted');
});

it('a browser without IndexedDB holds nothing, which reads as deleted', async () => {
  vi.stubGlobal('indexedDB', undefined);
  expect(await deleteBlueprintDb()).toBe('deleted');
});
