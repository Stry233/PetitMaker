// @vitest-environment jsdom
/**
 * Taking an assistant job back discards every later edit on the open map, so the verbs refuse by
 * themselves: while a job runs, for a record made on another map or on a map it cannot name, and
 * where nothing of the job would come off. A rewind that ran is a fact of the log: the job reads
 * rewound from then on, whatever the undo stack does later.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TerrainType, type GridState } from '../../../core/model/types';
import type { CommandExecutor } from '../../../core/commands/command-executor';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { useEditorStore } from '../../../state/store';
import { append, eventsOf } from '../../../agent/core/log';
import { isRewound, takeBackStanding, type JobView, type TakeBackFacts } from '../../../agent/panel';
import { liveHandSteps, takeBackJob, takeBackTo } from '../../../agent/panel-runtime';
import { createExecutor as createAgentExecutor } from '../../../agent/exec/executor';
import { panelView, useAgentSession } from '../../../agent/session/session-store';
import { composerRoute } from '../../../agent/core/loop/input/composer-routing';
import { makeState, paintCmd } from '../../_support/map-state';

/** The open map's id, as `makeState` names its template. */
const HERE = 'test';

let executor: CommandExecutor;

/** Lays one undo entry on the open map. */
function edit(x: number): void {
  executor.execute(paintCmd([{ x, y: 2 }], TerrainType.Mountain, 1));
}

/** Files an order against `mapId` whose job checkpoints the stack as it stands, then edits twice. */
function startJob(mapId: string | undefined): void {
  const log = useAgentSession.getState().log;
  append(log, { kind: 'order', text: 'Raise a ridge', mapContext: '', ...(mapId !== undefined ? { mapId } : {}) });
  append(log, { kind: 'checkpoint', undoIndex: executor.historyDepth(), label: 'job' });
  edit(3);
  append(log, { kind: 'checkpoint', undoIndex: executor.historyDepth(), label: 'write' });
  edit(4);
}

function settleJob(): JobView {
  append(useAgentSession.getState().log, { kind: 'jobEnd', outcome: 'done', undoIndex: executor.historyDepth() });
  return panelView(useAgentSession.getState()).jobs.at(-1)!;
}

/** The settled record of `orderSeq` as the session reads it now. */
function record(orderSeq: number): JobView {
  return panelView(useAgentSession.getState()).jobs.find((job) => job.orderSeq === orderSeq)!;
}

/** The facts a card of this session reads a take-back against, with no job running. */
const atRest = (): TakeBackFacts => ({ running: false, undoDepth: executor.historyDepth() });

const lastEvent = () => eventsOf(useAgentSession.getState().log).at(-1)!;

/** Reads the session back from storage as a page reload does, the open map left as it is. */
function reload(): void {
  const session = useAgentSession.getState();
  session.hydrate();
  const stored = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((key) => [key, localStorage.getItem(key)!] as const);
  session.clearSession();
  for (const [key, value] of stored) localStorage.setItem(key, value);
  session.hydrate();
}

beforeEach(() => {
  localStorage.clear();
  useAgentSession.getState().clearSession();
  const map = makeState(20, 20) as GridState;
  executor = createExecutor(map, createDefaultRegistry());
  useEditorStore.setState({ gridState: map, commandExecutor: executor });
  edit(1);
});

afterEach(() => {
  useAgentSession.getState().clearSession();
  useEditorStore.setState({ gridState: null, commandExecutor: null });
});

describe('taking a job back', () => {
  it('[ASST-36] refuses while a job runs and leaves the map alone', () => {
    startJob(HERE);
    const running = panelView(useAgentSession.getState()).current!;
    const depth = executor.historyDepth();
    expect(takeBackJob(running)).toBe(false);
    expect(executor.historyDepth()).toBe(depth);
  });

  it('refuses a settled record while a later job runs', () => {
    startJob(HERE);
    const first = settleJob();
    startJob(HERE);
    const depth = executor.historyDepth();
    expect(takeBackJob(first)).toBe(false);
    expect(executor.historyDepth()).toBe(depth);
  });

  it('[ASST-36] refuses a record made on another map and leaves the map alone', () => {
    startJob('elsewhere');
    const job = settleJob();
    const depth = executor.historyDepth();
    expect(takeBackJob(job)).toBe(false);
    expect(executor.historyDepth()).toBe(depth);
  });

  it('refuses a record that names no map', () => {
    startJob(undefined);
    const job = settleJob();
    const depth = executor.historyDepth();
    expect(takeBackJob(job)).toBe(false);
    expect(executor.historyDepth()).toBe(depth);
  });

  it('rewinds this map to the job\'s first checkpoint, later edits included', () => {
    startJob(HERE);
    const job = settleJob();
    edit(6);
    expect(takeBackJob(job)).toBe(true);
    expect(executor.historyDepth()).toBe(1);
  });

  it('[ASST-09] runs as undo steps, so redo brings the job\'s steps back until the next edit', () => {
    startJob(HERE);
    const job = settleJob();
    const depth = executor.historyDepth();
    expect(takeBackJob(job)).toBe(true);
    while (executor.redoEdit());
    expect(executor.historyDepth(), 'redo restores every step the rewind took').toBe(depth);
    expect(takeBackJob(record(job.orderSeq)), 'the record still reads as rewound').toBe(false);
  });

  it('redo brings nothing of a rewound job back once the map was edited after the rewind', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackJob(job)).toBe(true);
    edit(6);
    const depth = executor.historyDepth();
    expect(executor.redoEdit()).toBe(false);
    expect(executor.historyDepth()).toBe(depth);
  });

  it('refuses a second press, since nothing is left to take back', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackJob(job)).toBe(true);
    expect(takeBackJob(job)).toBe(false);
    expect(executor.historyDepth()).toBe(1);
  });
});

describe('taking a job back to one of its checkpoints', () => {
  it('rewinds to that checkpoint and keeps the work before it', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackTo(job, 1)).toBe(true);
    expect(executor.historyDepth()).toBe(2);
  });

  it('refuses a checkpoint the job never recorded', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackTo(job, 7)).toBe(false);
    expect(executor.historyDepth()).toBe(3);
  });

  it('refuses while the job runs, and once it holds takes the stage back', () => {
    startJob(HERE);
    const log = useAgentSession.getState().log;
    expect(takeBackTo(panelView(useAgentSession.getState()).current!, 1)).toBe(false);
    expect(executor.historyDepth()).toBe(3);
    append(log, { kind: 'pauseRequested' });
    append(log, { kind: 'paused' });
    expect(takeBackTo(panelView(useAgentSession.getState()).current!, 1)).toBe(true);
    expect(executor.historyDepth()).toBe(2);
  });
});

describe('a rewind is a fact of the record', () => {
  it('[ASST-53] records which job was rewound and how far', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackJob(job)).toBe(true);
    expect(lastEvent()).toMatchObject({ kind: 'rewound', orderSeq: job.orderSeq, undoIndex: 1 });
    expect(isRewound(record(job.orderSeq))).toBe(true);
  });

  it('records nothing where the rewind is refused', () => {
    startJob('elsewhere');
    const job = settleJob();
    const events = eventsOf(useAgentSession.getState().log).length;
    expect(takeBackJob(job)).toBe(false);
    expect(eventsOf(useAgentSession.getState().log)).toHaveLength(events);
    expect(isRewound(record(job.orderSeq))).toBe(false);
  });

  it('[ASST-53] keeps a job rewound to its start rewound after a later edit by hand, and offers no rewind of it', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackJob(job)).toBe(true);
    edit(6);
    const after = record(job.orderSeq);
    expect(isRewound(after)).toBe(true);
    expect(takeBackStanding(after, 'whole', atRest())).toEqual({ refused: 'nothing' });
    expect(takeBackStanding(after, 1, atRest())).toEqual({ refused: 'nothing' });
    const depth = executor.historyDepth();
    expect(takeBackJob(after)).toBe(false);
    expect(executor.historyDepth(), 'the edit made by hand stays').toBe(depth);
  });

  it('[ASST-53] does not read a job as rewound when its edits are undone by hand, nor unmark a rewound one on redo', () => {
    startJob(HERE);
    const job = settleJob();
    executor.undoEdit();
    executor.undoEdit();
    expect(executor.historyDepth()).toBe(1);
    expect(isRewound(record(job.orderSeq))).toBe(false);
    executor.redoEdit();
    executor.redoEdit();
    expect(takeBackJob(record(job.orderSeq))).toBe(true);
    executor.redoEdit();
    expect(isRewound(record(job.orderSeq))).toBe(true);
    expect(takeBackStanding(record(job.orderSeq), 'whole', atRest())).toEqual({ refused: 'nothing' });
  });

  it('[ASST-53] shows the steps from a rewound checkpoint on as taken back, and offers only what is left', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackTo(job, 1)).toBe(true);
    const after = record(job.orderSeq);
    expect(isRewound(after)).toBe(false);
    expect(after.checkpoints.map((c) => c.rewound === true)).toEqual([false, true]);
    expect(takeBackStanding(after, 1, atRest())).toEqual({ refused: 'nothing' });
    expect(takeBackStanding(after, 'whole', atRest())).toEqual({ at: 1, cost: { steps: 1, mine: 0 } });
  });

  it('[ASST-09] counts work laid after a partial rewind as later work, not as the job\'s', () => {
    startJob(HERE);
    const job = settleJob();
    expect(takeBackTo(job, 1)).toBe(true);
    edit(6);
    edit(7);
    expect(takeBackStanding(record(job.orderSeq), 'whole', atRest())).toEqual({ at: 1, cost: { steps: 3, mine: 2 } });
  });

  it('[ASST-09] counts a later job\'s edits as later work, and reads that job rewound once they are taken back with it', () => {
    startJob(HERE);
    const first = settleJob();
    startJob(HERE);
    const second = settleJob();
    expect(takeBackStanding(first, 'whole', atRest())).toEqual({ at: 1, cost: { steps: 4, mine: 2 } });
    expect(takeBackJob(first)).toBe(true);
    edit(6);
    expect(isRewound(record(second.orderSeq))).toBe(true);
    expect(takeBackStanding(record(second.orderSeq), 'whole', atRest())).toEqual({ refused: 'nothing' });
  });

  it('[ASST-09] counts as later work the edits of a job that began below this one\'s end', () => {
    startJob(HERE);
    const first = settleJob();
    executor.undoEdit();
    startJob(HERE);
    settleJob();
    // The first job keeps one entry of its own (depth 1 to 2); the second laid two above it.
    expect(takeBackStanding(record(first.orderSeq), 'whole', atRest())).toEqual({ at: 1, cost: { steps: 3, mine: 2 } });
  });

  it('[ASST-09] counts the edits made by hand while the job ran as not the job\'s, for a held job and a finished one', async () => {
    const map = useEditorStore.getState().gridState!;
    const assistant = createAgentExecutor({ getState: () => map, getExecutor: () => executor, getRegion: () => [] });
    /** One edit as the assistant makes it, through its own tool. */
    const build = async (x: number): Promise<void> => {
      const done = await assistant.execute({ name: 'paint_terrain', args: { shape: 'rect', x1: x, y1: 8, x2: x, y2: 8, terrain: 'mountain', elevation: 1 }, callId: `build-${x}` });
      expect(done.isError, done.content).toBe(false);
    };
    const facts = (): TakeBackFacts => ({ ...atRest(), byHand: liveHandSteps()! });
    const log = useAgentSession.getState().log;
    append(log, { kind: 'order', text: 'Raise a ridge', mapContext: '', mapId: HERE });
    append(log, { kind: 'checkpoint', undoIndex: executor.historyDepth(), label: 'job' });
    await build(3);
    edit(12);
    await build(5);

    append(log, { kind: 'paused' });
    const held = panelView(useAgentSession.getState()).current!;
    expect(takeBackStanding(held, 'whole', facts())).toEqual({ at: 1, cost: { steps: 3, mine: 1 } });

    append(log, { kind: 'resumed' });
    const job = settleJob();
    expect(takeBackStanding(job, 'whole', facts())).toEqual({ at: 1, cost: { steps: 3, mine: 1 } });
    edit(13);
    expect(takeBackStanding(record(job.orderSeq), 'whole', facts())).toEqual({ at: 1, cost: { steps: 4, mine: 2 } });
  });

  it('[ASST-53] settles a held job rewound to its start as ended and rewound, so the next words are a new order', () => {
    startJob(HERE);
    const log = useAgentSession.getState().log;
    append(log, { kind: 'paused' });
    const held = panelView(useAgentSession.getState()).current!;
    expect(takeBackJob(held)).toBe(true);
    const view = panelView(useAgentSession.getState());
    expect(view.current).toBeUndefined();
    expect(view.held).toBeUndefined();
    expect(view.phase).toBe('ended');
    expect(composerRoute(view.phase)).toBe('order');
    expect(view.jobs.at(-1)).toMatchObject({ orderSeq: held.orderSeq, outcome: 'aborted', endUndoIndex: 1 });
    expect(isRewound(view.jobs.at(-1)!)).toBe(true);
  });

  it('[ASST-53] settles a job held at its turn allowance the same way once it is rewound to its start', () => {
    startJob(HERE);
    const log = useAgentSession.getState().log;
    append(log, { kind: 'jobEnd', outcome: 'capped', undoIndex: executor.historyDepth() });
    const held = panelView(useAgentSession.getState()).jobs.at(-1)!;
    expect(panelView(useAgentSession.getState()).held).toEqual({ why: 'allowance' });
    expect(takeBackJob(held)).toBe(true);
    const view = panelView(useAgentSession.getState());
    expect(view.held).toBeUndefined();
    expect(composerRoute(view.phase)).toBe('order');
    expect(view.jobs).toHaveLength(1);
    expect(view.jobs[0]).toMatchObject({ orderSeq: held.orderSeq, outcome: 'aborted' });
    expect(isRewound(view.jobs[0]!)).toBe(true);
  });

  it('keeps a held job held when it is rewound to a later checkpoint', () => {
    startJob(HERE);
    const log = useAgentSession.getState().log;
    append(log, { kind: 'paused' });
    expect(takeBackTo(panelView(useAgentSession.getState()).current!, 1)).toBe(true);
    const view = panelView(useAgentSession.getState());
    expect(view.phase).toBe('stopped');
    expect(view.current!.checkpoints.map((c) => c.rewound === true)).toEqual([false, true]);
  });

  it('[ASST-53] leaves a job held across a reload on offer to be continued when part of it is rewound', () => {
    startJob(HERE);
    reload();
    expect(useAgentSession.getState().restored).toBe(true);
    expect(takeBackTo(panelView(useAgentSession.getState()).current!, 1)).toBe(true);
    expect(panelView(useAgentSession.getState()).phase).toBe('stopped');
    expect(useAgentSession.getState().restored).toBe(true);
  });

  it('keeps the mark when another record is cleared, and drops it with its own record', () => {
    startJob(HERE);
    const first = settleJob();
    startJob(HERE);
    const second = settleJob();
    expect(takeBackJob(second)).toBe(true);
    useAgentSession.getState().clearRecords([first.orderSeq]);
    expect(isRewound(record(second.orderSeq))).toBe(true);
    useAgentSession.getState().clearRecords([second.orderSeq]);
    expect(eventsOf(useAgentSession.getState().log).some((e) => e.kind === 'rewound')).toBe(false);
  });
});
