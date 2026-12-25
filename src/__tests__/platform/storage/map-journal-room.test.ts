// @vitest-environment jsdom
/**
 * The room the map journal has in local storage, which another page of the origin can take: the
 * answer is learned by writing, and asked again only once the store may have changed.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { mapJournalFits, removeMapJournal, storeMapJournal, storePref } from '../../../platform/storage/prefs';

beforeEach(() => localStorage.clear());

describe('the room the map journal has', () => {
  /** Another tool of the origin fills local storage to the last character. */
  function fill(): void {
    for (const size of [1_000_000, 100_000, 10_000, 1_000, 100, 10, 1]) {
      for (let n = 0; n < 100; n++) {
        try { localStorage.setItem(`other-tool:fill-${size}-${n}`, 'x'.repeat(size)); } catch { break; }
      }
    }
  }
  const empty = (): void => { for (const key of Object.keys(localStorage)) if (key.startsWith('other-tool:')) localStorage.removeItem(key); };
  const otherPageWrote = (): void => { window.dispatchEvent(new StorageEvent('storage')); };

  it('says an entry fits where local storage would take it, and leaves nothing behind', () => {
    otherPageWrote();
    expect(mapJournalFits(200_000)).toBe(true);
    expect(localStorage.length).toBe(0);
  });

  it('says none fits once another page has filled the store, and asks again only when the store may have changed', () => {
    otherPageWrote();
    expect(mapJournalFits(200_000)).toBe(true);
    fill();
    // Nothing told this page of the other's writes yet: the answer it has stands.
    expect(mapJournalFits(200_000)).toBe(true);
    otherPageWrote();
    expect(mapJournalFits(200_000)).toBe(false);
    empty();
    expect(mapJournalFits(200_000)).toBe(false);
    otherPageWrote();
    expect(mapJournalFits(200_000)).toBe(true);
  });

  it('asks again after this page journaled or took an entry out', () => {
    otherPageWrote();
    expect(mapJournalFits(200_000)).toBe(true);
    fill();
    storeMapJournal('m1', '{}');
    expect(mapJournalFits(200_000)).toBe(false);
    empty();
    removeMapJournal('m1');
    expect(mapJournalFits(200_000)).toBe(true);
  });

  /** Another tool of the origin fills local storage until `free` characters more would still be taken. */
  function leaveRoom(free: number): void {
    let low = 0;
    let high = 6_000_000;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      let taken = true;
      try {
        localStorage.setItem('other-tool:fill', 'x'.repeat(mid));
        localStorage.setItem('other-tool:room', 'y'.repeat(free));
      } catch { taken = false; }
      localStorage.removeItem('other-tool:room');
      if (taken) low = mid; else high = mid - 1;
    }
    localStorage.setItem('other-tool:fill', 'x'.repeat(low));
  }

  it('answers for the entry asked about, whatever larger size it tries first', () => {
    leaveRoom(40_000);
    otherPageWrote();
    expect(mapJournalFits(9_346)).toBe(true);
    expect(mapJournalFits(60_000)).toBe(false);
    expect(localStorage.length).toBe(1);
  });

  it('asks again after this page stored something else of its own', () => {
    leaveRoom(200_000);
    otherPageWrote();
    expect(mapJournalFits(100_000)).toBe(true);
    expect(storePref('autosave', 'p'.repeat(190_000))).toBe('stored');
    expect(mapJournalFits(100_000)).toBe(false);
  });
});
