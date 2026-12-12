// @vitest-environment jsdom
/** Local-data reset: everything this origin persists must be gone after the wipe. */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { __resetStorageGate } from '../../../platform/storage/storage-gate';

// jsdom's localStorage descriptor is flaky under some node versions (see
// key-storage.test.ts); stub a plain in-memory implementation.
const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
});
vi.stubGlobal('sessionStorage', {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
});

// Each test's wipe is followed by the reload that opens storage again.
afterEach(() => __resetStorageGate());

describe('wipeLocalData', () => {
  it('[FILE-33] clears every persisted key and survives the missing IndexedDB vault', async () => {
    const { wipeLocalData } = await import('../../../io/storage/local-reset');
    const { autosave } = await import('../../../editor/session/autosave');
    localStorage.setItem('petit-agent-settings-v1', '{"keys":{"claude":"c2stc2VjcmV0"}}');
    localStorage.setItem('petit-planet-autosave', '{"cells":[]}');
    localStorage.setItem('petit-planet-locale', 'en');
    localStorage.setItem('petit-planet-ui-zoom', '1.2');

    await wipeLocalData(autosave); // deleteVault resolves even with no indexedDB (jsdom)

    expect(localStorage.getItem('petit-agent-settings-v1')).toBeNull();
    expect(localStorage.getItem('petit-planet-autosave')).toBeNull();
    expect(localStorage.getItem('petit-planet-locale')).toBeNull();
    expect(localStorage.getItem('petit-planet-ui-zoom')).toBeNull();
  });
});

describe('an autosave still owed when the wipe runs', () => {
  async function owedThenWiped() {
    const { autosave } = await import('../../../editor/session/autosave');
    const { wipeLocalData } = await import('../../../io/storage/local-reset');
    const { createGridState } = await import('../../../core/model/template');
    const { resolveTemplate } = await import('../../../config/maps/resolve');
    const { readStoredPref } = await import('../../../platform/storage/prefs');
    const { TerrainType } = await import('../../../core/model/types');
    mem.clear();
    const state = createGridState(resolveTemplate(undefined));
    state.cells[30]![30]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
    autosave.schedule(state);
    await wipeLocalData(autosave);
    const stored = () => { const r = readStoredPref('autosave'); return r.available ? r.raw : null; };
    return { stored, isSuspended: autosave.isSuspended, setSuspended: autosave.setSuspended };
  }

  it('[FILE-33] is not written by the reload\'s pagehide', async () => {
    const { stored, isSuspended, setSuspended } = await owedThenWiped();
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toBeNull();
    expect(isSuspended()).toBe(true);
    setSuspended(false);
  });

  it('[FILE-33] is not written when its debounce fires after the wipe', async () => {
    vi.useFakeTimers();
    try {
      const { stored, setSuspended } = await owedThenWiped();
      vi.advanceTimersByTime(10_000);
      expect(stored()).toBeNull();
      setSuspended(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a reset while a Show me stands', () => {
  it('[FILE-33] leaves nothing written after the wipe, the view it lent out included', async () => {
    const { autosave } = await import('../../../editor/session/autosave');
    const { wipeLocalData } = await import('../../../io/storage/local-reset');
    const { useEditorStore } = await import('../../../state/store');
    const s = () => useEditorStore.getState();
    s().setViewMode('2d');
    s().startTour(1);
    s().setTourPhase({ kind: 'show', card: 1, step: 0 });
    s().poseTour({ view: '3d' });
    mem.clear();
    await wipeLocalData(autosave);
    window.dispatchEvent(new Event('pagehide'));
    expect([...mem.keys()]).toEqual([]);
    s().finishTour();
    autosave.setSuspended(false);
  });
});

describe('an assistant session still owed when the wipe runs', () => {
  async function session() {
    const { autosave } = await import('../../../editor/session/autosave');
    const { wipeLocalData } = await import('../../../io/storage/local-reset');
    const { useAgentSession } = await import('../../../agent/session/session-store');
    const { append } = await import('../../../agent/core/log');
    mem.clear();
    const order = (): void => { append(useAgentSession.getState().log, { kind: 'order', text: 'a farm by the river', mapContext: '' }); };
    const wipe = async (): Promise<void> => { await wipeLocalData(autosave); autosave.setSuspended(false); };
    return { order, wipe };
  }

  it('[FILE-33] is not written by the reload\'s pagehide', async () => {
    const { order, wipe } = await session();
    order();
    await wipe();
    window.dispatchEvent(new Event('pagehide'));
    expect([...mem.keys()]).toEqual([]);
  });

  it('[FILE-33] is not written when its debounce fires after the wipe', async () => {
    vi.useFakeTimers();
    try {
      const { order, wipe } = await session();
      order();
      await wipe();
      vi.advanceTimersByTime(10_000);
      expect([...mem.keys()]).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('[FILE-33] is not written for an order that arrives while the wipe runs or after it', async () => {
    vi.useFakeTimers();
    try {
      const { order, wipe } = await session();
      const wiping = wipe();
      order();
      await wiping;
      order();
      window.dispatchEvent(new Event('pagehide'));
      vi.advanceTimersByTime(10_000);
      expect([...mem.keys()]).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a setting changed after the wipe began', () => {
  it('[FILE-33] is not stored, and no database is opened again', async () => {
    const { autosave } = await import('../../../editor/session/autosave');
    const { wipeLocalData } = await import('../../../io/storage/local-reset');
    const { writePref } = await import('../../../platform/storage/prefs');
    const { sealSecret } = await import('../../../platform/storage/vault');
    const open = vi.fn(() => { throw new Error('opened after the wipe'); });
    vi.stubGlobal('indexedDB', { open, deleteDatabase: () => { const req = { onsuccess: null as null | (() => void) }; queueMicrotask(() => req.onsuccess?.()); return req; } });
    try {
      mem.clear();
      await wipeLocalData(autosave);
      expect(writePref('locale', 'en')).toBe(false);
      expect(await sealSecret('key')).toBeNull();
      expect(open).not.toHaveBeenCalled();
      expect([...mem.keys()]).toEqual([]);
    } finally {
      vi.stubGlobal('indexedDB', undefined);
      autosave.setSuspended(false);
    }
  });
});

describe('a database the browser does not confirm deleted', () => {
  type Answer = 'deleted' | 'failed' | 'blocked';
  const PAST_EVERY_DEADLINE_MS = 60_000;

  /** An IndexedDB that answers the blueprint database's deletions as `answers` say, in turn, then
   *  deletes it, and deletes every other database when asked; `asked` counts the blueprint database's. */
  async function browserAnswering(answers: Answer[]) {
    const { BROWSER_DATABASES } = await import('../../../platform/storage/prefs');
    const count = { asked: 0 };
    vi.stubGlobal('indexedDB', {
      deleteDatabase: (name: string) => {
        const mine = name === BROWSER_DATABASES.blueprints;
        if (mine) count.asked++;
        const how = (mine ? answers.shift() : undefined) ?? 'deleted';
        const req = { onsuccess: null as null | (() => void), onerror: null as null | (() => void), onblocked: null as null | (() => void) };
        queueMicrotask(() => (how === 'deleted' ? req.onsuccess : how === 'failed' ? req.onerror : req.onblocked)?.());
        return req;
      },
    });
    return count;
  }

  async function reset() {
    const { autosave } = await import('../../../editor/session/autosave');
    const { wipeLocalData } = await import('../../../io/storage/local-reset');
    const wipe = async (): Promise<unknown> => { try { return await wipeLocalData(autosave); } finally { autosave.setSuspended(false); } };
    return { wipe };
  }

  afterEach(() => { vi.useRealTimers(); vi.stubGlobal('indexedDB', undefined); });

  it('[FILE-33] answers that everything is gone once the browser deleted each database', async () => {
    await browserAnswering([]);
    const { wipe } = await reset();
    expect(await wipe()).toBe(true);
  });

  it('[FILE-33] asks again for a deletion the browser refused, and is complete once that succeeds', async () => {
    const count = await browserAnswering(['failed']);
    const { wipe } = await reset();
    expect(await wipe()).toBe(true);
    expect(count.asked).toBe(2);
  });

  it('[FILE-33] answers that data is left when a deletion stays blocked, and the command says so', async () => {
    const { runCommand } = await import('../../../editor/commands/run');
    const { setToastPresenter } = await import('../../../platform/channels/toast-bus');
    const { translate } = await import('../../../i18n/context');
    await browserAnswering(['blocked', 'blocked', 'blocked', 'blocked']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { wipe } = await reset();
    const wiping = wipe();
    await vi.advanceTimersByTimeAsync(PAST_EVERY_DEADLINE_MS);
    expect(await wiping).toBe(false);

    const shown = vi.fn();
    const stop = setToastPresenter(shown);
    try {
      const running = runCommand('app.reset_local_data');
      await vi.advanceTimersByTimeAsync(PAST_EVERY_DEADLINE_MS);
      expect((await running).ok).toBe(false);
      expect(shown).toHaveBeenCalledWith(translate('modal.settings_reset_unfinished'), 'error');
    } finally {
      stop();
      const { autosave } = await import('../../../editor/session/autosave');
      autosave.setSuspended(false);
    }
  });
});
