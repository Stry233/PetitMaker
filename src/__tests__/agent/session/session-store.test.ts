// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { append, createLog } from '../../../agent/core/log';
import { SUBAGENT_MAX_TURNS } from '../../../agent/core/loop/job/governor';
import type { HelperSource } from '../../../agent/core/view/helper-view';
import { deriveView } from '../../../agent/core/view/project-view';
import { returnSteers } from '../../../agent/core/loop/input/steering';
import type { SessionEventInput } from '../../../agent/core/types';
import { helperViews, jobRunningIn, panelView, useAgentSession } from '../../../agent/session/session-store';
import { PREFS } from '../../../platform/storage/prefs';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  // The store is a module singleton and hydrate() no-ops on an active job, so a test that leaves an
  // order unfinished would carry it into the next; clearSession() resets regardless.
  useAgentSession.getState().clearSession();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

/** One 60fps frame, enough for the fake clock to run a queued `requestAnimationFrame`. */
const FRAME_MS = 20;

describe('the log the store BOOTS on', () => {
  /**
   * The app calls `hydrate()` only when a map is restored, so every other launch runs on the boot
   * log, which has to be wired for epochs and saves by itself. A fresh module is the only way to see
   * it: the suite's `clearSession()` re-adopts and would mask an unwired boot log.
   */
  it('bumps the epoch on an append with no hydrate() ever called', async () => {
    vi.resetModules();
    const fresh = await import('../../../agent/session/session-store');
    const before = fresh.useAgentSession.getState().epoch;
    append(fresh.useAgentSession.getState().log, { kind: 'steer', text: 'go' });
    expect(fresh.useAgentSession.getState().epoch).toBe(before + 1);
  });

  it('saves the boot session, so the next launch has one to restore', async () => {
    vi.resetModules();
    const fresh = await import('../../../agent/session/session-store');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    append(fresh.useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: '' });
    vi.advanceTimersByTime(600);
    expect(setItem).toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('agent session store', () => {
  it('hydrates an empty log and wires the subscription exactly once across a double hydrate', () => {
    useAgentSession.getState().hydrate();
    expect(useAgentSession.getState().log.events).toHaveLength(0);

    useAgentSession.getState().hydrate();
    useAgentSession.getState().hydrate();

    const epochBefore = useAgentSession.getState().epoch;
    append(useAgentSession.getState().log, { kind: 'steer', text: 'go' });
    expect(useAgentSession.getState().epoch).toBe(epochBefore + 1);
  });

  it('debounces the save: three rapid appends write storage exactly once after 500ms+', () => {
    useAgentSession.getState().hydrate();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
    append(useAgentSession.getState().log, { kind: 'steer', text: 'faster' });
    append(useAgentSession.getState().log, { kind: 'steer', text: 'faster still' });

    expect(setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    expect(setItem.mock.calls.filter(([k]) => k === PREFS.agentLogV3.key)).toHaveLength(1);
  });

  it.each(['pagehide', 'visibilitychange'])('writes the owed save at once on %s, as a phone may never run the timer', (event) => {
    useAgentSession.getState().hydrate();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    setItem.mockClear();
    append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    (event === 'pagehide' ? window : document).dispatchEvent(new Event(event));
    hidden.mockRestore();
    expect(setItem.mock.calls.filter(([k]) => k === PREFS.agentLogV3.key)).toHaveLength(1);
    vi.advanceTimersByTime(600);
    expect(setItem.mock.calls.filter(([k]) => k === PREFS.agentLogV3.key)).toHaveLength(1);
    setItem.mockRestore();
  });

  /** Every epoch re-folds the log for every reader, so one per delta would cost token rate times log
   *  length. An append and a clear bypass the coalescing so live parts never lag the log. */
  describe('setLive is coalesced to one epoch per frame', () => {

    it('clearSession drops a pending snapshot rather than letting it land on the fresh log', () => {
      useAgentSession.getState().hydrate();
      append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
      useAgentSession.getState().setLive([{ kind: 'text', text: 'mid sentence', done: false }]);

      useAgentSession.getState().clearSession();
      vi.advanceTimersByTime(FRAME_MS);

      expect(useAgentSession.getState().live).toBeNull();
    });
  });

  it('hydrate flushes a pending debounced save before re-reading storage, so nothing is lost or ghost-written', () => {
    useAgentSession.getState().hydrate();
    append(useAgentSession.getState().log, { kind: 'steer', text: 'go' });

    // Re-hydrate well inside the 500ms debounce window.
    useAgentSession.getState().hydrate();

    const reread = (useAgentSession.getState().log.events as { kind: string; text?: string }[])
      .filter((e) => e.kind === 'steer').map((e) => e.text);
    expect(reread).toEqual(['go']);

    // No stale timer from the discarded log survives to ghost-write storage later.
    vi.advanceTimersByTime(1000);
    const stored = JSON.parse(localStorage.getItem(PREFS.agentLogV3.key)!) as { events: { kind: string; text?: string }[] };
    expect(stored.events.filter((e) => e.kind === 'steer').map((e) => e.text)).toEqual(['go']);

    // The re-adopted log still saves normally on its own debounce.
    append(useAgentSession.getState().log, { kind: 'steer', text: 'new one' });
    vi.advanceTimersByTime(600);
    const storedAfter = JSON.parse(localStorage.getItem(PREFS.agentLogV3.key)!) as { events: { kind: string; text?: string }[] };
    expect(storedAfter.events.filter((e) => e.kind === 'steer').map((e) => e.text)).toEqual(['go', 'new one']);
  });

  it('hydrate no-ops while a job is active, keeping the same log adopted (no split-brain, no synthetic paused)', () => {
    useAgentSession.getState().hydrate();
    append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
    // No jobEnd, so the job is active. Settling the debounced save leaves hydrate's own flush idle.
    vi.advanceTimersByTime(600);

    const liveLog = useAgentSession.getState().log;
    useAgentSession.getState().hydrate();

    expect(useAgentSession.getState().log).toBe(liveLog);
    expect(useAgentSession.getState().log.events.some((e) => e.kind === 'paused')).toBe(false);

    // The retained log's subscription is still wired.
    const epochBefore = useAgentSession.getState().epoch;
    append(useAgentSession.getState().log, { kind: 'steer', text: 'go faster' });
    expect(useAgentSession.getState().epoch).toBe(epochBefore + 1);
  });

  /**
   * `restored` tells a hold made in this page from one read back from storage, which the log alone
   * cannot. It falls on the first append a job makes: a job resumed and paused again here is a live hold.
   */
  describe('restored: the session came back from storage', () => {
    it('is false on a boot log, true after a hydrate that found one, and false again on the first append', () => {
      expect(useAgentSession.getState().restored).toBe(false);

      append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
      append(useAgentSession.getState().log, { kind: 'jobEnd', outcome: 'done' });
      vi.advanceTimersByTime(600);

      useAgentSession.getState().hydrate();
      expect(useAgentSession.getState().restored).toBe(true);

      append(useAgentSession.getState().log, { kind: 'order', text: 'more', mapContext: 'ctx' });
      expect(useAgentSession.getState().restored).toBe(false);
    });

    it('stays false where the hydrate found nothing to read back', () => {
      localStorage.clear();
      useAgentSession.getState().hydrate();
      expect(useAgentSession.getState().restored).toBe(false);
    });
  });

  /** The fresh log saves over the corrupt bytes within a second, so the store holds them for the
   *  notice that offers to export them. */
  it('keeps the unreadable bytes for the notice that is about them, and drops them with it', () => {
    localStorage.setItem(PREFS.agentLogV3.key, '{not json');
    useAgentSession.getState().hydrate();
    expect(useAgentSession.getState().storageNotice).toBe('corrupt');
    expect(useAgentSession.getState().corruptRaw).toBe('{not json');

    useAgentSession.getState().dismissStorageNotice();
    expect(useAgentSession.getState().corruptRaw).toBeNull();
  });

  it('clearSession empties the log, persists immediately, and leaves other keys alone', () => {
    useAgentSession.getState().hydrate();
    append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });

    localStorage.setItem('some-other-pref', 'kept');

    useAgentSession.getState().clearSession();

    expect(useAgentSession.getState().log.events).toHaveLength(0);
    const stored = JSON.parse(localStorage.getItem(PREFS.agentLogV3.key)!);
    expect(stored.events).toHaveLength(0);
    expect(localStorage.getItem('some-other-pref')).toBe('kept');
  });

  describe('storageNotice: the storage banner\'s producer', () => {
    afterEach(() => vi.restoreAllMocks());

    it('a debounced save that returns pruned sets storageNotice to pruned', () => {
      useAgentSession.getState().hydrate();
      append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
      append(useAgentSession.getState().log, { kind: 'compaction', summary: 'summary', retainedFromSeq: 1 });
      append(useAgentSession.getState().log, { kind: 'steer', text: 'after compaction' });

      vi.spyOn(Storage.prototype, 'setItem')
        .mockImplementationOnce(() => { throw new DOMException('quota exceeded', 'QuotaExceededError'); });
      vi.advanceTimersByTime(600);

      expect(useAgentSession.getState().storageNotice).toBe('pruned');
    });

    it('a debounced save that fails twice sets storageNotice to lost', () => {
      useAgentSession.getState().hydrate();
      append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });

      vi.spyOn(Storage.prototype, 'setItem')
        .mockImplementation(() => { throw new DOMException('quota exceeded', 'QuotaExceededError'); });
      vi.advanceTimersByTime(600);

      expect(useAgentSession.getState().storageNotice).toBe('lost');
    });

    it('a later saved save clears a standing pruned/lost notice', () => {
      useAgentSession.getState().hydrate();
      append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });

      const setItem = vi.spyOn(Storage.prototype, 'setItem')
        .mockImplementationOnce(() => { throw new DOMException('quota exceeded', 'QuotaExceededError'); });
      vi.advanceTimersByTime(600);
      expect(useAgentSession.getState().storageNotice).toBe('pruned');
      setItem.mockRestore();

      append(useAgentSession.getState().log, { kind: 'steer', text: 'go' });
      vi.advanceTimersByTime(600);

      expect(useAgentSession.getState().storageNotice).toBeNull();
    });

    it('hydrate over corrupt bytes sets corrupt, and no later save auto-clears it: only dismissStorageNotice does', () => {
      localStorage.setItem(PREFS.agentLogV3.key, '{not json');

      useAgentSession.getState().hydrate();
      expect(useAgentSession.getState().storageNotice).toBe('corrupt');

      append(useAgentSession.getState().log, { kind: 'steer', text: 'go' });
      vi.advanceTimersByTime(600);
      expect(useAgentSession.getState().storageNotice).toBe('corrupt');

      useAgentSession.getState().dismissStorageNotice();
      expect(useAgentSession.getState().storageNotice).toBeNull();
    });

    it('clearSession resets the notice', () => {
      localStorage.setItem(PREFS.agentLogV3.key, '{not json');
      useAgentSession.getState().hydrate();
      expect(useAgentSession.getState().storageNotice).toBe('corrupt');

      useAgentSession.getState().clearSession();

      expect(useAgentSession.getState().storageNotice).toBeNull();
    });
  });
});

describe('a held job and the session under it', () => {
  const stored = JSON.stringify({ v: 3, events: [
    { seq: 1, at: 0, kind: 'order', text: 'an order of the stored session', mapContext: '' },
    { seq: 2, at: 0, kind: 'jobEnd', outcome: 'done' },
  ] });
  const HOLDS: Record<string, SessionEventInput[]> = {
    'the user stopped': [{ kind: 'paused' }],
    'held at its turn allowance': [{ kind: 'jobEnd', outcome: 'capped', undoIndex: 0 }],
    'held on an error': [{ kind: 'incident', error: { cls: 'quota', detail: 'no credit' } }, { kind: 'jobEnd', outcome: 'incident', undoIndex: 0 }],
  };

  it.each(Object.keys(HOLDS))('[ASST-12] a job %s runs nothing, so the map is free and a saved session is restored under it', (hold) => {
    const log = useAgentSession.getState().log;
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    expect(jobRunningIn(useAgentSession.getState()), 'a job in flight holds the map').toBe(true);
    for (const e of HOLDS[hold]!) append(log, e);
    expect(panelView(useAgentSession.getState()).held).toBeDefined();
    expect(jobRunningIn(useAgentSession.getState())).toBe(false);

    vi.advanceTimersByTime(600);
    localStorage.setItem(PREFS.agentLogV3.key, stored);
    useAgentSession.getState().hydrate();
    expect(JSON.stringify(useAgentSession.getState().log.events)).toContain('an order of the stored session');
  });

  it('[ASST-26] a job in flight keeps its session: nothing is restored over it', () => {
    const log = useAgentSession.getState().log;
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    vi.advanceTimersByTime(600);
    localStorage.setItem(PREFS.agentLogV3.key, stored);
    useAgentSession.getState().hydrate();
    expect(useAgentSession.getState().log).toBe(log);
  });
});

describe('notes handed back to the user', () => {
  const session = () => useAgentSession.getState();

  it('[ASST-58] holds returned notes until a composer takes them, and gives each up once', () => {
    session().returnNotes(['make the roofs red']);
    session().returnNotes([]);
    session().returnNotes(['and the doors blue']);
    expect(session().takeReturnedNotes()).toBe('make the roofs red\nand the doors blue');
    expect(session().takeReturnedNotes()).toBeNull();
    expect(session().returnedNotes).toBeNull();
  });

  it('[ASST-58] hands back the note a saved session still held in its queue, and delivers it to no later job', () => {
    const log = session().log;
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    append(log, { kind: 'steer', text: 'make the roofs red' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    vi.advanceTimersByTime(600);

    session().hydrate();

    expect(deriveView(session().log).queuedSteers).toEqual([]);
    expect(session().restored).toBe(true);
    expect(session().takeReturnedNotes()).toBe('make the roofs red');
  });

  it('[ASST-58] gives a note handed back and not yet sent to the composer again after a reload, once', () => {
    const log = session().log;
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    append(log, { kind: 'steer', text: 'make the roofs red' });
    append(log, { kind: 'steer', text: 'and the doors blue' });
    append(log, { kind: 'paused' });
    session().returnNotes(returnSteers(log));
    expect(session().returnedNotes).toBe('make the roofs red\nand the doors blue');
    vi.advanceTimersByTime(600);

    // The page reloads before any composer took the text: memory is gone, the stored log is not.
    useAgentSession.setState({ returnedNotes: null });
    session().hydrate();
    expect(session().takeReturnedNotes()).toBe('make the roofs red\nand the doors blue');
    expect(deriveView(session().log).queuedSteers).toEqual([]);

    // Words sent since are the user's answer to it: a later reload hands nothing back.
    append(session().log, { kind: 'resumed', note: 'make the roofs red' });
    append(session().log, { kind: 'paused' });
    vi.advanceTimersByTime(600);
    session().hydrate();
    expect(session().returnedNotes).toBeNull();
  });

  it('[ASST-58] hands back the note queued for a job that clearing a record stopped', () => {
    const log = session().log;
    const past = append(log, { kind: 'order', text: 'an earlier job', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    append(log, { kind: 'steer', text: 'make the roofs red' });

    session().clearRecord(past.seq);

    expect(session().log).not.toBe(log);
    expect(deriveView(session().log).queuedSteers).toEqual([]);
    expect(session().takeReturnedNotes()).toBe('make the roofs red');
  });

  it('drops returned notes with the session', () => {
    session().returnNotes(['make the roofs red']);
    session().clearSession();
    expect(session().returnedNotes).toBeNull();
  });
});

/** Clearing is session metadata keyed by `orderSeq`, not a model-visible log event. The marks reset
 * whenever the log identity changes because sequence numbers are local to a log. */
describe('the marks of cleared records', () => {
  const cleared = () => [...useAgentSession.getState().cleared];

  it('marks a cleared record', () => {
    useAgentSession.getState().clearRecord(7);
    expect(cleared()).toEqual([7]);
  });

  it('survive a hydrate round trip', () => {
    useAgentSession.getState().hydrate();
    append(useAgentSession.getState().log, { kind: 'order', text: 'build', mapContext: 'ctx' });
    append(useAgentSession.getState().log, { kind: 'jobEnd', outcome: 'done' });
    useAgentSession.getState().clearRecord(2);
    vi.advanceTimersByTime(600);

    useAgentSession.getState().hydrate();

    expect(cleared()).toEqual([2]);
  });

  /** Seqs are local to a log: when the stored log is absent or unreadable, its marks go too, or the
   *  next session's first record would inherit them. */
  it('drop when the log they belong to does not come back', () => {
    useAgentSession.getState().clearRecord(1);
    localStorage.removeItem(PREFS.agentLogV3.key);

    useAgentSession.getState().hydrate();

    expect(cleared()).toEqual([]);
  });

  it('drop on a fresh session, storage and all', () => {
    useAgentSession.getState().clearRecord(2);
    vi.advanceTimersByTime(600);

    useAgentSession.getState().clearSession();

    expect(cleared()).toEqual([]);
    useAgentSession.getState().hydrate();
    expect(cleared()).toEqual([]);
  });

  it('[ASST-60] reads the jobs an older saved session filed away as ordinary past jobs', () => {
    const log = useAgentSession.getState().log;
    const order = append(log, { kind: 'order', text: 'an order filed away long ago', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    vi.advanceTimersByTime(600);
    localStorage.setItem(PREFS.agentMarksV3.key, JSON.stringify({ v: 3, filed: [order.seq], cleared: [] }));

    useAgentSession.getState().hydrate();

    const state = useAgentSession.getState();
    expect(cleared()).toEqual([]);
    expect(panelView(state).jobs.map((job) => job.orderSeq)).toEqual([order.seq]);
    expect(JSON.stringify(state.log.events)).toContain('an order filed away long ago');
  });

  it('[ASST-12] opens an older saved session that holds a pending pause, an approval for always and filed records together', () => {
    localStorage.setItem(PREFS.agentLogV3.key, JSON.stringify({ v: 3, events: [
      { seq: 1, at: 0, kind: 'order', text: 'an order filed away long ago', mapContext: '' },
      { seq: 2, at: 0, kind: 'jobEnd', outcome: 'done' },
      { seq: 3, at: 0, kind: 'order', text: 'raise two terraces', mapContext: '' },
      { seq: 4, at: 0, kind: 'gateAsked', gateId: 'g1', scope: 'tool', summary: 'raise a terrace' },
      { seq: 5, at: 0, kind: 'gateAnswered', gateId: 'g1', answer: 'allow-always' },
      { seq: 6, at: 0, kind: 'pauseRequested' },
    ] }));
    localStorage.setItem(PREFS.agentMarksV3.key, JSON.stringify({ v: 3, filed: [1], cleared: [] }));

    useAgentSession.getState().hydrate();

    const state = useAgentSession.getState();
    expect(state.corruptRaw).toBeNull();
    expect(state.restored).toBe(true);
    const view = panelView(state);
    expect(view.jobs.map((job) => job.orderSeq)).toEqual([1]);
    expect(view).toMatchObject({ phase: 'stopped', held: { why: 'stopped' } });
    expect(view.current).toMatchObject({ orderSeq: 3, asks: [{ verdict: 'approved-rest' }] });

    append(state.log, { kind: 'resumed' });
    const continued = panelView(useAgentSession.getState());
    expect(continued.held).toBeUndefined();
    expect(continued.current).toMatchObject({ orderSeq: 3, asks: [{ verdict: 'approved-rest' }] });
  });
});

describe('clearing removes provider context and stored transcripts', () => {
  it('erases the transcript immediately and cancels the older pending save', () => {
    const log = useAgentSession.getState().log;
    const order = append(log, { kind: 'order', text: 'deleted private request', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    useAgentSession.getState().clearRecord(order.seq);
    expect(useAgentSession.getState().log.events).toEqual([]);
    expect(localStorage.getItem(PREFS.agentLogV3.key)).not.toContain('deleted private request');
    vi.advanceTimersByTime(600);
    expect(localStorage.getItem(PREFS.agentLogV3.key)).not.toContain('deleted private request');
    useAgentSession.getState().hydrate();
    expect(useAgentSession.getState().log.events).toEqual([]);
    const next = append(useAgentSession.getState().log, { kind: 'order', text: 'new request', mapContext: '' });
    expect(useAgentSession.getState().cleared.has(next.seq)).toBe(false);
  });

  it('erases legacy hidden records and their summaries on hydration', () => {
    const log = useAgentSession.getState().log;
    const order = append(log, { kind: 'order', text: 'legacy secret', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'compaction', summary: 'legacy secret summary', retainedFromSeq: order.seq });
    vi.advanceTimersByTime(600);
    localStorage.setItem(PREFS.agentMarksV3.key, JSON.stringify({ v: 3, filed: [order.seq], cleared: [order.seq] }));
    useAgentSession.getState().hydrate();
    expect(useAgentSession.getState().log.events).toEqual([]);
    expect(localStorage.getItem(PREFS.agentLogV3.key)).not.toContain('legacy secret');
  });
});

describe('the helpers the store publishes', () => {
  /** A helper one request into its task, as its executor publishes it. */
  function helper(): HelperSource {
    const log = createLog();
    append(log, { kind: 'order', text: '', mapContext: '' });
    return {
      helper: { label: 'hill', task: 'raise a hill', turns: SUBAGENT_MAX_TURNS, area: { origin: { x: 0, y: 0 }, width: 10, height: 10 } },
      log, live: null, waiting: false,
    };
  }

  it('[ASST-68] reads each helper through the lead\'s projection, the same view until it moves', () => {
    const source = helper();
    useAgentSession.getState().setChildLive('d1', source);

    const views = helperViews(useAgentSession.getState());
    expect(views.d1).toMatchObject({ label: 'hill', state: 'thinking', turn: { n: 1, of: SUBAGENT_MAX_TURNS }, ops: [] });
    expect(helperViews(useAgentSession.getState())).toBe(views);

    append(source.log, { kind: 'assistant', parts: [{ kind: 'tool', callId: 'c1', name: 'draw_area', input: {}, argsDone: true }], stop: 'tool-calls' });
    useAgentSession.getState().setChildLive('d1', { ...source });
    expect(helperViews(useAgentSession.getState()).d1).toMatchObject({ state: 'working', doing: 'draw_area' });
  });

  it('[ASST-68] shows a helper\'s reasoning as it arrives, and never lets it stand over the helper\'s end', () => {
    const source = helper();
    useAgentSession.getState().setChildLive('d1', source);
    useAgentSession.getState().setChildLive('d1', { ...source, live: [{ kind: 'reasoning', text: 'The hill goes in the corner.', done: false }] });
    expect(helperViews(useAgentSession.getState()).d1!.thought).toBeUndefined();
    vi.advanceTimersByTime(FRAME_MS);
    expect(helperViews(useAgentSession.getState()).d1!.thought?.live).toBe('The hill goes in the corner.');

    // The turn still arriving is published again, and the helper ends before the frame.
    useAgentSession.getState().setChildLive('d1', { ...source, live: [{ kind: 'reasoning', text: 'The hill goes in the corner. Done.', done: false }] });
    append(source.log, { kind: 'jobEnd', outcome: 'done' });
    useAgentSession.getState().setChildLive('d1', { ...source });
    vi.advanceTimersByTime(FRAME_MS);
    expect(helperViews(useAgentSession.getState()).d1).toMatchObject({ state: 'done' });

    useAgentSession.getState().setChildLive(null, null);
    expect(helperViews(useAgentSession.getState())).toEqual({});
  });
});
