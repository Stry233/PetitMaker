import { describe, expect, it } from 'vitest';
import type { CommandExecutor } from '../../../../core/commands/command-executor';
import { append, createLog } from '../../../../agent/core/log';
import { jobUndoFloor } from '../../../../agent/core/loop/job/job-reads';
import { TOOL_FACTS } from '../../../../agent/tools';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';

/** Counts undo/redo calls over a stack of `size` entries with `undone` more already taken back,
 *  without a map or a rule registry. `perEdit` entries go at once, as one map undo takes several
 *  back while it restores the map's legality. */
function fakeExecutor(size: number, undone = 0, perEdit = 1) {
  const stack: object[] = Array.from({ length: size }, () => ({}));
  const back: object[] = Array.from({ length: undone }, () => ({}));
  const takes = new Map<object, number>(back.map((entry, i) => [entry, i + 1]));
  let take = undone;
  let depth = size;
  let undoCalls = 0;
  let redoCalls = 0;
  const exec = {
    historyDepth: () => depth,
    getUndoEntries: () => stack.slice(),
    getRedoEntries: () => back.slice(),
    takeOf: (entry: object) => takes.get(entry),
    sourceOf: () => undefined,
    // Every entry of this double is the assistant's own.
    ownOnTop: () => depth,
    heldOpen: () => false,
    undoEdit: () => {
      if (depth === 0) return false;
      for (let n = Math.min(perEdit, depth); n > 0; n--) { const entry = stack.pop()!; takes.set(entry, ++take); back.push(entry); }
      depth = stack.length;
      undoCalls += 1;
      return true;
    },
    redoEdit: () => {
      if (back.length === 0) return false;
      for (let n = Math.min(perEdit, back.length); n > 0; n--) stack.push(back.pop()!);
      depth = stack.length; redoCalls += 1;
      return true;
    },
  };
  return {
    exec: exec as unknown as CommandExecutor,
    depth: () => depth,
    undoCalls: () => undoCalls,
    redoCalls: () => redoCalls,
  };
}

function makeDeps(over: { exec: CommandExecutor; undoFloor?: () => number }): AgentToolDeps {
  return {
    getState: () => ({}) as never,
    getExecutor: () => over.exec,
    getRegion: () => [],
    ...(over.undoFloor ? { undoFloor: over.undoFloor } : {}),
    takenBack: new Map(),
  };
}

const call = (name: string, input: Record<string, unknown>) => ({ id: 'c1', name, input });

describe('agent undo floor', () => {
  it('[ASST-08] undoes only the entries the job itself pushed', async () => {
    const { exec, undoCalls } = fakeExecutor(5);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    const r = await executeToolCall(call('undo', { steps: 10 }), deps);
    expect(undoCalls()).toBe(2);
    expect(r.isError).toBe(false);
    expect(r.content).toContain('2');
  });

  it('[ASST-08] stops at the floor when one undo takes several entries back', async () => {
    const { exec, depth } = fakeExecutor(5, 0, 2);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    await executeToolCall(call('undo', { steps: 10 }), deps);
    expect(depth()).toBe(3);
  });

  it('[ASST-08] leaves an undo that would cross the floor', async () => {
    const { exec, depth } = fakeExecutor(6, 0, 2);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    const r = await executeToolCall(call('undo', { steps: 10 }), deps);
    expect(depth()).toBeGreaterThanOrEqual(3);
    expect(r.content).toContain('Undid 1 step');
  });

  it('[ASST-08] redoes nothing the user undid before the job', async () => {
    const { exec, redoCalls, depth } = fakeExecutor(3, 2);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    const r = await executeToolCall(call('redo', { steps: 5 }), deps);
    expect(depth()).toBe(3);
    expect(r.content).toContain('0');
    expect(redoCalls()).toBe(0);
  });

  it('[ASST-08] redoes only as far as its own undo took back', async () => {
    const { exec, depth } = fakeExecutor(5, 2);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    await executeToolCall(call('undo', { steps: 1 }), deps);
    expect(depth()).toBe(4);
    await executeToolCall(call('redo', { steps: 5 }), deps);
    expect(depth()).toBe(5);
  });

  it('reports zero rather than an error when nothing sits above the floor', async () => {
    const { exec, undoCalls } = fakeExecutor(3);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    const r = await executeToolCall(call('undo', { steps: 1 }), deps);
    expect(undoCalls()).toBe(0);
    expect(r.isError).toBe(false);
    expect(r.content).toContain('0');
  });

  it('undoes the whole stack when no floor is wired', async () => {
    const { exec, undoCalls } = fakeExecutor(2);
    await executeToolCall(call('undo', { steps: 5 }), makeDeps({ exec }));
    expect(undoCalls()).toBe(2);
  });

  it('redo replays what undo popped', async () => {
    const { exec, redoCalls } = fakeExecutor(5);
    const deps = makeDeps({ exec, undoFloor: () => 3 });
    await executeToolCall(call('undo', { steps: 2 }), deps);
    const r = await executeToolCall(call('redo', { steps: 2 }), deps);
    expect(redoCalls()).toBe(2);
    expect(r.isError).toBe(false);
  });

  it('[ASST-16] gates undo and redo as the job\'s other edits, since both stop at the job\'s floor', () => {
    expect(TOOL_FACTS.access('undo')).toBe('write');
    expect(TOOL_FACTS.access('redo')).toBe('write');
  });
});

describe('jobUndoFloor', () => {
  it('[ASST-08] is the undo index the running job checkpointed', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    expect(jobUndoFloor(log)).toBe(0);
    append(log, { kind: 'checkpoint', undoIndex: 4, label: 'job' });
    expect(jobUndoFloor(log)).toBe(4);
  });

  it('falls back to zero for a later job that has not written yet', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'first', mapContext: '' });
    append(log, { kind: 'checkpoint', undoIndex: 4, label: 'job' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'order', text: 'second', mapContext: '' });
    expect(jobUndoFloor(log)).toBe(0);
  });
});
