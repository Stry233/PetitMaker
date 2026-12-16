/** A held job taken on again is the same job: under a new turn allowance, after an error, and in logs earlier versions wrote. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter, type ScriptedTurn } from '../../../_support/agent/scripted-adapter';
import type { Adapter } from '../../../../agent/core/adapter';
import { syncStageCheckpoints } from '../../../../agent/core/loop/calls';
import { answerGate } from '../../../../agent/core/loop/input/gates';
import { landedWriteCount, planProgress, turnCount } from '../../../../agent/core/loop/job/governor';
import { isJobActive, jobUndoFloor, planOwed, restApproved } from '../../../../agent/core/loop/job/job-reads';
import { takeBackStanding } from '../../../../agent/core/view/job-readings';
import { stallReading } from '../../../../agent/core/loop/stream/stream-idle';
import { append, createLog, eventsOf } from '../../../../agent/core/log';
import { runJob, type LoopDeps } from '../../../../agent/core/loop/loop';
import { deriveView } from '../../../../agent/core/view/project-view';
import { deriveHold, derivePhase } from '../../../../agent/core/phase/phase-fold';
import { composerRoute } from '../../../../agent/core/loop/input/composer-routing';

function deps(adapter: Adapter, maxTurns: number): LoopDeps {
  return {
    model: 'scripted-model',
    system: 'system prompt',
    tools: [],
    executor: { async execute(call) { return { content: `did ${call.callId}`, isError: false }; }, facts: stubFacts(), describe: (c) => c.name },
    oversight: 'yolo',
    sameModel: true,
    signal: new AbortController().signal,
    undoStackSize: () => 0,
    sleep: async () => {},
    adapter,
    maxTurns,
  };
}

const read = (callId: string): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: 'inspect_region', args: {}, rawArgs: '{}' }] }] });
const sent = (adapter: { requests: { messages: unknown }[] }, i: number): string => JSON.stringify(adapter.requests[i]!.messages);

describe('a job that spent its turn allowance', () => {
  it('[ASST-55] is held, and each continuation runs the same job under a new allowance counted from there', async () => {
    const adapter = createScriptedAdapter([
      read('c1'), read('c2'), read('c3'), read('c4'),
      { events: [{ t: 'text', delta: 'All four looked at. Anything else?' }, { t: 'done', stop: 'stop' }] },
    ]);
    const log = createLog(() => 1);
    const order = append(log, { kind: 'order', text: 'look around', mapContext: '' });
    append(log, { kind: 'checkpoint', undoIndex: 4, label: 'job' });

    expect(await runJob(log, deps(adapter, 2))).toBe('capped');
    expect(adapter.requests).toHaveLength(2);
    expect(deriveView(log)).toMatchObject({ phase: 'capped', held: { why: 'allowance' } });
    expect(composerRoute(derivePhase(log)), 'typed words continue it').toBe('resume-note');

    append(log, { kind: 'resumed' });
    expect(isJobActive(log)).toBe(true);
    expect(await runJob(log, deps(adapter, 2)), 'two more turns, not the two already spent').toBe('capped');
    expect(adapter.requests).toHaveLength(4);
    expect(sent(adapter, 2)).toContain('spent its turn allowance and the user has continued it with a new one');

    append(log, { kind: 'resumed' });
    expect(await runJob(log, deps(adapter, 2))).toBe('done');
    expect(adapter.requests).toHaveLength(5);

    const view = deriveView(log);
    expect(eventsOf(log).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(view.jobs).toHaveLength(1);
    expect(view.jobs[0]).toMatchObject({ orderSeq: order.seq, outcome: 'done' });
    expect(view.jobs[0]!.ops.map((op) => op.callId), 'the work before each hold stays on its record').toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(view.jobs[0]!.checkpoints, 'and so does the point a take-back rewinds to').toHaveLength(1);
    expect(jobUndoFloor(log)).toBe(4);
    expect(view.phase).toBe('idle');
  });

  it('[ASST-55] is ended by a stop, after which nothing continues it', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'look around', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'capped', undoIndex: 0 });
    append(log, { kind: 'jobEnd', outcome: 'aborted', undoIndex: 0 });

    const view = deriveView(log);
    expect(view).toMatchObject({ phase: 'ended', jobs: [{ outcome: 'aborted' }] });
    expect(view.held).toBeUndefined();
    expect(view.jobs).toHaveLength(1);
  });
});

describe('a job held on an error', () => {
  it('[ASST-86] comes back as the running job when it is continued, with what it had done', () => {
    const log = createLog(() => 1);
    const order = append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, { kind: 'checkpoint', undoIndex: 2, label: 'job' });
    append(log, { kind: 'incident', error: { cls: 'network', detail: 'no answer' }, on: { provider: 'claude', model: 'm', keyStamp: 1 } });
    append(log, { kind: 'jobEnd', outcome: 'incident', undoIndex: 3 });
    expect(deriveView(log)).toMatchObject({ phase: 'incident', held: { why: 'error' }, jobs: [{ orderSeq: order.seq, errorCls: 'network' }] });

    append(log, { kind: 'resumed' });
    const view = deriveView(log);
    expect(view.held).toBeUndefined();
    expect(view.jobs).toHaveLength(0);
    expect(view.current).toMatchObject({ orderSeq: order.seq });
    expect(view.current!.checkpoints).toHaveLength(1);
    expect(isJobActive(log)).toBe(true);
    expect(jobUndoFloor(log)).toBe(2);
  });

  it('[ASST-86] retries the turn that failed, telling the model the job was continued', async () => {
    const adapter = createScriptedAdapter([
      read('c1'),
      { error: { cls: 'quota', detail: 'out of credit' } },
      { events: [{ t: 'text', delta: 'Looked. Anything else?' }, { t: 'done', stop: 'stop' }] },
    ]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'look around', mapContext: '' });

    expect(await runJob(log, deps(adapter, 10))).toBe('incident');
    expect(deriveHold(log)).toEqual({ why: 'error' });

    append(log, { kind: 'resumed' });
    expect(await runJob(log, deps(adapter, 10))).toBe('done');
    expect(adapter.requests).toHaveLength(3);
    expect(sent(adapter, 2)).toContain('did c1');
    expect(sent(adapter, 2)).toContain('stopped on a provider error and the user has continued it');
    expect(deriveView(log).jobs).toEqual([expect.objectContaining({ outcome: 'done' })]);
  });

  it('[ASST-86] is over for good where the same job would only fail again', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, { kind: 'incident', error: { cls: 'overflow', detail: 'too long' } });
    append(log, { kind: 'jobEnd', outcome: 'incident', undoIndex: 0 });
    expect(deriveView(log)).toMatchObject({ phase: 'failed', jobs: [{ outcome: 'incident', errorCls: 'overflow' }] });
    expect(deriveHold(log)).toBeUndefined();
    expect(composerRoute(derivePhase(log))).toBe('order');
  });
});

describe('a job stopped and continued', () => {
  const write = (callId: string): ScriptedTurn =>
    ({ events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: 'paint_terrain', args: {}, rawArgs: '{}' }] }] });
  const done: ScriptedTurn = { events: [{ t: 'text', delta: 'Painted. Anything else?' }, { t: 'done', stop: 'stop' }] };
  const strict = (adapter: Adapter, signal: AbortSignal): LoopDeps => ({
    ...deps(adapter, 8), oversight: 'strict', signal,
    executor: { async execute(call) { return { content: `did ${call.callId}`, isError: false }; }, facts: stubFacts(['paint_terrain']), describe: (c) => c.name },
  });
  const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  const asked = (log: ReturnType<typeof createLog>) => eventsOf(log).flatMap((e) => (e.kind === 'gateAsked' ? [e.callId] : []));

  it('[ASST-12] asks again the question its stop left open, then the next one, and none of a helper that stopped with it', async () => {
    const adapter = createScriptedAdapter([
      { events: [{ t: 'done', stop: 'tool-calls', final: [
        { callId: 'c1', name: 'paint_terrain', args: {}, rawArgs: '{}' }, { callId: 'c2', name: 'paint_terrain', args: {}, rawArgs: '{}' },
      ] }] },
      done,
    ]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'paint two fields', mapContext: '' });
    const stop = new AbortController();
    const first = runJob(log, strict(adapter, stop.signal));
    await settle();
    const own = deriveView(log).gates!;
    expect(own.map((gate) => gate.callId)).toEqual(['c1']);
    // A helper's question is mirrored onto its lead's log and names no call of the lead.
    append(log, { kind: 'gateAsked', gateId: 'helper-gate', scope: 'tool', summary: 'a helper asks' });
    expect(deriveView(log).gates).toHaveLength(2);

    stop.abort();
    expect(await first).toBe('paused');
    expect(deriveView(log)).toMatchObject({ phase: 'stopped', held: { why: 'stopped' } });
    expect(deriveView(log).gates).toBeUndefined();
    expect(() => answerGate(log, own[0]!.gateId, 'allow'), 'a held job takes no answer').toThrow();

    append(log, { kind: 'resumed' });
    const second = runJob(log, strict(adapter, new AbortController().signal));
    await settle();
    const again = deriveView(log).gates!;
    expect(deriveView(log).phase).toBe('gated');
    expect(again.map((gate) => gate.callId), 'the call still owed is asked about again, alone').toEqual(['c1']);
    expect(deriveView(log).current!.asks.map((ask) => ask.gateId), 'the record keeps one question').toEqual([again[0]!.gateId]);
    for (const stale of [own[0]!.gateId, 'helper-gate']) expect(() => answerGate(log, stale, 'skip'), stale).toThrow();

    answerGate(log, again[0]!.gateId, 'allow');
    await settle();
    expect(deriveView(log).gates!.map((gate) => gate.callId)).toEqual(['c2']);
    answerGate(log, deriveView(log).gates![0]!.gateId, 'allow');
    expect(await second).toBe('done');
    expect(asked(log)).toEqual(['c1', undefined, 'c1', 'c2']);
    expect(deriveView(log).jobs[0]!.ops.map((op) => [op.callId, op.status])).toEqual([['c1', 'ok'], ['c2', 'ok']]);
  });

  it('[ASST-12] drops the question its stop left open where the call no longer needs an answer, and a late answer changes nothing', async () => {
    const stop = new AbortController();
    const during: string[] = [];
    const adapter = createScriptedAdapter([
      write('c1'),
      () => { during.push(derivePhase(log), ...(deriveView(log).gates ?? []).map((gate) => gate.gateId)); return [{ t: 'text', delta: 'Painted. Anything else?' }, { t: 'done', stop: 'stop' }]; },
    ]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'paint a field', mapContext: '' });
    const first = runJob(log, strict(adapter, stop.signal));
    await settle();
    const left = deriveView(log).gates![0]!.gateId;
    stop.abort();
    expect(await first).toBe('paused');

    // Oversight is loosened while the job is held, so the edit runs unasked when it is continued.
    append(log, { kind: 'resumed' });
    expect(await runJob(log, { ...strict(adapter, new AbortController().signal), oversight: 'yolo' })).toBe('done');
    expect(during, 'the turn after the edit reads no open question').toEqual(['thinking']);
    expect(asked(log)).toEqual(['c1']);

    // A log that carries an answer to the question after its call returned reads the edit as made.
    append(log, { kind: 'order', text: 'paint another', mapContext: '' });
    append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId: 'd1', name: 'paint_terrain', input: {}, argsDone: true }], stop: 'tool-calls' });
    append(log, { kind: 'gateAsked', gateId: 'late', scope: 'tool', callId: 'd1', summary: 'paint' });
    append(log, { kind: 'toolResult', callId: 'd1', name: 'paint_terrain', content: 'ok', isError: false, write: true });
    expect(derivePhase(log), 'a question never outlives its call').toBe('thinking');
    append(log, { kind: 'gateAnswered', gateId: 'late', answer: 'skip' });
    expect(deriveView(log).current!.ops.map((op) => op.status)).toEqual(['ok']);
    expect(deriveView(log).jobs[0]!.asks.map((ask) => ask.gateId), 'the dropped question is off the record').not.toContain(left);
  });

  it('[ASST-64] reads as running its steps while a continued job runs the calls its hold left owed', async () => {
    const adapter = createScriptedAdapter([write('c1'), done]);
    const log = createLog(() => 1000);
    append(log, { kind: 'order', text: 'paint', mapContext: '' });
    expect(await runJob(log, { ...deps(adapter, 1), executor: strict(adapter, new AbortController().signal).executor })).toBe('capped');
    expect(deriveView(log).jobs[0]!.ops.map((op) => [op.callId, op.status]), 'a call the held job has not started').toEqual([['c1', 'owed']]);

    append(log, { kind: 'resumed' });
    expect(deriveView(log, { turns: 1 }).turn, 'still the turn that asked for the call').toEqual({ n: 1, of: 1 });
    const seen: unknown[] = [];
    const executor: LoopDeps['executor'] = {
      async execute(call) {
        const view = deriveView(log);
        seen.push(view.phase, stallReading(view, 0, 1000 + 60 * 60_000));
        return { content: `did ${call.callId}`, isError: false };
      },
      facts: stubFacts(['paint_terrain']), describe: (c) => c.name,
    };
    await runJob(log, { ...deps(adapter, 1), executor });
    expect(seen, 'no stall notice shows over a step at work').toEqual(['executing', null]);
  });

  it('[ASST-64] reads the same of a job continued after an error that left calls of its turn owed', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, { kind: 'assistant', parts: [
      { kind: 'tool', callId: 'd1', name: 'delegate_task', input: {}, argsDone: true },
      { kind: 'tool', callId: 'w2', name: 'paint_terrain', input: {}, argsDone: true },
    ], stop: 'tool-calls' });
    append(log, { kind: 'toolResult', callId: 'd1', name: 'delegate_task', content: 'failed', isError: true });
    append(log, { kind: 'incident', error: { cls: 'quota', detail: 'no credit' } });
    append(log, { kind: 'jobEnd', outcome: 'incident', undoIndex: 0 });
    expect(deriveView(log).jobs[0]!.ops.map((op) => op.status)).toEqual(['error', 'owed']);

    append(log, { kind: 'resumed' });
    expect(derivePhase(log)).toBe('executing');
    append(log, { kind: 'toolResult', callId: 'w2', name: 'paint_terrain', content: 'ok', isError: false, write: true });
    expect(derivePhase(log)).toBe('thinking');

    append(log, { kind: 'jobEnd', outcome: 'aborted', undoIndex: 0 });
    append(log, { kind: 'resumed' });
    expect(derivePhase(log), 'an ended job owes nothing').toBe('ended');
  });

  it('[ASST-53] builds a stage again after a rewind took it back: a new checkpoint, the plan and the counts stepped back, and the model told', async () => {
    const log = createLog(() => 1);
    const order = append(log, { kind: 'order', text: 'build', mapContext: '', mapId: 'm' });
    append(log, { kind: 'plan', stages: [{ label: 'Shape the ridge' }, { label: 'Plant the slope' }], revision: 1 });
    append(log, { kind: 'checkpoint', undoIndex: 2, label: 'job' });
    const paint = (callId: string) => {
      append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId, name: 'paint_terrain', input: {}, argsDone: true }], stop: 'tool-calls' });
      append(log, { kind: 'toolResult', callId, name: 'paint_terrain', content: 'ok', isError: false, write: true, detail: { cells: 4 } });
    };
    const sync = (depth: number) => syncStageCheckpoints(log, { ...deps(createScriptedAdapter([]), 8), undoStackSize: () => depth });
    paint('a1');
    append(log, { kind: 'stage', index: 1 });
    sync(5);
    paint('b1');
    expect(planProgress(log)).toMatchObject({ current: 1, nextLabel: 'Plant the slope' });
    expect(landedWriteCount(log)).toBe(2);

    append(log, { kind: 'paused' });
    append(log, { kind: 'rewound', orderSeq: order.seq, undoIndex: 5 });
    expect(deriveView(log).current!.checkpoints.map((c) => c.rewound === true)).toEqual([false, true]);
    expect(deriveView(log).current!.plan).toMatchObject({ currentIndex: 1, doneCount: 1 });
    expect(landedWriteCount(log), 'the edit of the stage taken back is no longer counted').toBe(1);
    expect(planProgress(log)).toMatchObject({ current: 1 });

    append(log, { kind: 'resumed' });
    const adapter = createScriptedAdapter([done]);
    sync(5);
    paint('b2');
    sync(6);
    expect(eventsOf(log).filter((e) => e.kind === 'checkpoint' && e.stageIndex === 1), 'the stage is checkpointed again, once').toHaveLength(2);
    expect(await runJob(log, { ...deps(adapter, 8), undoStackSize: () => 6 })).toBe('done');
    expect(JSON.stringify(adapter.requests[0]!.messages)).toContain('took back its work from stage 2');

    const job = deriveView(log).jobs[0]!;
    expect(job.checkpoints).toEqual([{ undoIndex: 2, label: 'job' }, { undoIndex: 5, label: 'stage', stageIndex: 1 }]);
    expect(takeBackStanding(job, 1, { running: false, undoDepth: 6 }), 'the rebuilt stage can be rewound again').toMatchObject({ at: 5 });
    expect(landedWriteCount(log)).toBe(2);
  });

  it('[ASST-76] keeps an approval of the rest of the job across a stop and a continuation, and ends it with the job', async () => {
    const stop = new AbortController();
    const adapter = createScriptedAdapter([write('c1'), () => { stop.abort(); return []; }, write('c2'), done]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'paint two fields', mapContext: '' });
    const first = runJob(log, strict(adapter, stop.signal));
    await settle();
    answerGate(log, deriveView(log).gates![0]!.gateId, 'allow-rest');
    expect(await first).toBe('paused');
    expect(restApproved(log)).toBe(true);

    append(log, { kind: 'resumed' });
    expect(await runJob(log, strict(adapter, new AbortController().signal))).toBe('done');
    expect(asked(log), 'the continued job asks about no later edit').toEqual(['c1']);
    expect(deriveView(log).jobs[0]!.ops.map((op) => op.callId)).toEqual(['c1', 'c2']);

    append(log, { kind: 'order', text: 'paint a third', mapContext: '' });
    expect(restApproved(log)).toBe(false);
  });

  it('[ASST-13] still owes a plan after a stop and a continuation where its plan was declined', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, { kind: 'gateAsked', gateId: 'g1', scope: 'plan', callId: 'p1', summary: 'the plan' });
    append(log, { kind: 'gateAnswered', gateId: 'g1', answer: 'skip' });
    expect(planOwed(log)).toBe(true);
    append(log, { kind: 'paused' });
    append(log, { kind: 'resumed' });
    expect(planOwed(log)).toBe(true);
    append(log, { kind: 'plan', stages: [{ label: 'Shape the ridge' }], revision: 2 });
    expect(planOwed(log)).toBe(false);
  });

  it('[ASST-55] shows the turn counted from the continuation, as the loop caps it', async () => {
    const adapter = createScriptedAdapter([read('c1'), read('c2'), read('c3'), read('c4')]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'look around', mapContext: '' });
    expect(await runJob(log, deps(adapter, 2))).toBe('capped');
    expect(turnCount(log, 2)).toEqual({ used: 2, allowance: 2, left: 0 });

    append(log, { kind: 'resumed' });
    expect(deriveView(log, { turns: 2 }).turn).toEqual({ n: 1, of: 2 });
    expect(turnCount(log, 2)).toEqual({ used: 0, allowance: 2, left: 2 });
    append(log, { kind: 'assistant', parts: [{ kind: 'text', text: 'Looking on.', done: true }], stop: 'stop' });
    expect(deriveView(log, { turns: 2 }).turn).toEqual({ n: 2, of: 2 });
    expect(turnCount(log, 2).left).toBe(1);
  });

  it('[ASST-67] leaves the time a job was held out of the time it worked', () => {
    let now = 0;
    const log = createLog(() => now);
    const at = (ms: number, e: Parameters<typeof append>[1]) => { now = ms; append(log, e); };
    at(0, { kind: 'order', text: 'build', mapContext: '' });
    at(10_000, { kind: 'assistant', parts: [{ kind: 'text', text: 'Working.', done: true }], stop: 'stop' });
    at(15_000, { kind: 'paused' });
    expect(deriveView(log).current!.worked).toEqual({ ms: 10_000 });
    at(3_600_000, { kind: 'resumed' });
    expect(deriveView(log).current!.worked).toEqual({ ms: 10_000, since: 3_600_000 });
    at(3_604_000, { kind: 'assistant', parts: [{ kind: 'text', text: 'Done.', done: true }], stop: 'stop' });
    at(3_604_000, { kind: 'jobEnd', outcome: 'capped', undoIndex: 0 });
    at(7_200_000, { kind: 'resumed' });
    at(7_203_000, { kind: 'jobEnd', outcome: 'done', undoIndex: 0 });
    expect(deriveView(log).jobs[0]!.worked).toEqual({ ms: 17_000 });
  });
});

describe('what cannot be continued', () => {
  it('[ASST-12] a finished job, and one another map stopped', () => {
    const done = createLog(() => 1);
    append(done, { kind: 'order', text: 'build', mapContext: '' });
    append(done, { kind: 'jobEnd', outcome: 'done', undoIndex: 0 });
    expect(deriveHold(done)).toBeUndefined();

    const left = createLog(() => 1);
    append(left, { kind: 'order', text: 'build', mapContext: '' });
    append(left, { kind: 'jobEnd', outcome: 'aborted', undoIndex: 0, stoppedBy: 'map-left' });
    expect(deriveHold(left)).toBeUndefined();
    expect(derivePhase(left)).toBe('ended');

    // A stray continuation changes neither.
    append(done, { kind: 'resumed' });
    append(left, { kind: 'resumed' });
    expect([derivePhase(done), isJobActive(done)]).toEqual(['idle', false]);
    expect(derivePhase(left)).toBe('ended');
  });
});

describe('logs written by earlier versions', () => {
  it('[ASST-12] read a job left waiting to pause as stopped, and continue it', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, { kind: 'assistant', parts: [{ kind: 'text', text: 'working', done: true }], stop: 'stop' });
    append(log, { kind: 'pauseRequested' });
    expect(deriveView(log)).toMatchObject({ phase: 'stopped', held: { why: 'stopped' } });

    append(log, { kind: 'resumed' });
    expect(deriveView(log).held).toBeUndefined();
    expect(isJobActive(log)).toBe(true);
  });

  it('[ASST-86] read an error that kept no connection as one Continue can retry', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, { kind: 'incident', error: { cls: 'rate-limit', detail: 'slow down' } });
    append(log, { kind: 'jobEnd', outcome: 'incident', undoIndex: 0 });
    const view = deriveView(log);
    expect(view).toMatchObject({ phase: 'incident', held: { why: 'error' } });
    expect(view.jobs[0]!.failedOn).toBeUndefined();
  });
});
