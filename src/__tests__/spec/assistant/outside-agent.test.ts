/**
 * An outside agent at the live map: its calls are a job of the page's one runner, gated by the
 * oversight level, taken back whole, and never at work beside a job of the in-app assistant.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { MAP_LIST } from '../../../config/maps';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { eventsOf } from '../../../agent/core/log';
import { answerGate, pendingGate } from '../../../agent/core/loop/input/gates';
import { skippedCallResult, unknownTool } from '../../../agent/core/loop/request/nudges';
import { deriveView } from '../../../agent/core/view/project-view';
import { MAP_TAKEN, type Oversight } from '../../../agent/core/types';
import { CALLER_QUIET_MS } from '../../../agent/core/view/job-readings';
import { mapOpenElsewhere, seatTaken } from '../../../agent/exec/outside-seat';
import { createRunner, type RunnerConfig } from '../../../agent/exec/runner';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { takeBackJob } from '../../../agent/panel/verbs';
import { deserializeLog, serializeLog } from '../../../agent/session/log-codec';
import { useAgentSession } from '../../../agent/session/session-store';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import type { Scripted } from '../../_support/agent/scripted-connect';

vi.mock('../../../agent/providers/connect', async (real) => (await import('../../_support/agent/scripted-connect')).scriptedConnect(await real()));
// The order's text check is the export's; here every text passes unless a test has it refuse all.
const check = vi.hoisted(() => ({ refuses: false, asked: 0 }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async () => { check.asked++; return check.refuses ? { allowed: false, reason: 'refused' } : { allowed: true }; },
}));

const TREE = 'tree-ginkgo';
const CALLER = 'Test Host';
const editor = () => useEditorStore.getState();
const log = () => useAgentSession.getState().log;
const kinds = () => eventsOf(log()).map((e) => e.kind);
const trees = () => [...editor().gridState!.objects.values()].filter((o) => o.catalogId === TREE).length;
const lastJob = () => deriveView(log()).jobs.at(-1)!;
/** Lets the job in flight run to its next wait: real tools take more than one drain. */
const settle = async (): Promise<void> => { for (let i = 0; i < 2000; i++) await Promise.resolve(); };
const quiet = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(CALLER_QUIET_MS); await settle(); };

function runner(oversight: Oversight, turns: ScriptedTurn[] = [], mapTaken?: () => boolean) {
  const cfg: RunnerConfig & Scripted = {
    ...(mapTaken ? { mapTaken } : {}),
    providerId: 'claude', apiKey: 'test-key', model: 'scripted-model', oversight,
    makeToolDeps: () => makeToolDeps({ vision: false, session: agentSessionPort }),
    makeOutsideDeps: (caller) => makeToolDeps({ vision: false, session: agentSessionPort, outside: caller }),
    registry: createDefaultRegistry(), session: agentSessionPort,
    scripted: createScriptedAdapter(turns),
  };
  return createRunner(cfg);
}
const plant = (x: number) => ({ catalogId: TREE, x, y: 5 });

beforeEach(() => {
  vi.useFakeTimers();
  useAgentSession.getState().clearSession();
  editor().initMap(makeTemplate(20, 20), createDefaultRegistry());
  editor().setRegion([], 'agent');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('an outside agent at the live map', () => {
  spec('ASST-108', 'makes each call a step of one job, which ends once the agent is quiet and is taken back whole', async () => {
    const live = runner('yolo');
    const caller = live.outside(CALLER);
    const first = await caller.host.call('place_object', plant(3));
    const second = await caller.host.call('place_object', plant(8));
    expect([first.isError, second.isError]).toEqual([false, false]);
    expect(trees()).toBe(2);
    expect(live.active(), 'the job stays open for the next call').toBe(true);
    expect(eventsOf(log()).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(deriveView(log()).current).toMatchObject({ outside: CALLER });

    await quiet();
    expect(live.active()).toBe(false);
    expect(lastJob()).toMatchObject({ outcome: 'done', outside: CALLER });
    expect(takeBackJob(lastJob())).toBe(true);
    expect(trees(), 'the take-back removes the whole of the job').toBe(0);

    await caller.host.call('place_object', plant(12));
    expect(eventsOf(log()).filter((e) => e.kind === 'order'), 'a call after the job ended begins another').toHaveLength(2);
    caller.leave();
    await settle();
  });

  spec('ASST-108', 'ends the job as stopped when the agent leaves, keeps its edits and takes no call after', async () => {
    const live = runner('yolo');
    const caller = live.outside(CALLER);
    await caller.host.call('place_object', plant(3));
    caller.leave();
    await settle();
    expect(live.active()).toBe(false);
    expect(deriveView(log()).held, 'nobody is left to continue it').toBeFalsy();
    expect(lastJob()).toMatchObject({ outcome: 'aborted' });
    const late = await caller.host.call('place_object', plant(8));
    expect(late.isError).toBe(true);
    expect(trees()).toBe(1);
  });

  spec('ASST-108', 'records the job so that a reload ends it and a stored session opens', async () => {
    const live = runner('yolo');
    const caller = live.outside(CALLER);
    await caller.host.call('place_object', plant(3));
    const stored = deserializeLog(serializeLog(log()))!;
    expect(deriveView(stored).current).toMatchObject({ outside: CALLER });
    caller.leave();
    await settle();
  });

  spec('ASST-109', 'holds a call at the oversight level until the user answers, and runs it once allowed', async () => {
    const live = runner('strict');
    const caller = live.outside(CALLER);
    let answered = false;
    const call = caller.host.call('place_object', plant(3)).then((answer) => { answered = true; return answer; });
    await settle();
    expect(answered, 'the call waits for the user').toBe(false);
    expect(trees()).toBe(0);
    answerGate(log(), pendingGate(log())!.gateId, 'allow');
    expect((await call).isError).toBe(false);
    expect(trees()).toBe(1);
    caller.leave();
    await settle();
  });

  spec('ASST-109', 'answers a declined call as the in-app assistant is answered, and goes on with the next', async () => {
    const live = runner('strict');
    const caller = live.outside(CALLER);
    const declined = caller.host.call('place_object', plant(3));
    await settle();
    answerGate(log(), pendingGate(log())!.gateId, 'skip');
    expect((await declined).content).toBe(skippedCallResult());
    expect(live.active(), 'a declined step does not end the job').toBe(true);

    const next = caller.host.call('place_object', plant(8));
    await settle();
    answerGate(log(), pendingGate(log())!.gateId, 'allow');
    expect((await next).isError).toBe(false);
    expect(trees()).toBe(1);
    caller.leave();
    await settle();
  });

  spec('ASST-109', 'holds a planet switch for the user\'s answer under Autopilot, and leaves the map and its undo history when declined', async () => {
    const live = runner('yolo');
    const caller = live.outside(CALLER);
    expect((await caller.host.call('place_object', plant(3))).isError, 'an edit runs unasked under Autopilot').toBe(false);
    const open = editor().gridState;
    let answered = false;
    const moved = caller.host.call('run_app_action', { id: 'planets.switch', planet: MAP_LIST[0]!.id }).then((answer) => { answered = true; return answer; });
    await settle();
    expect(answered, 'the call waits for the user').toBe(false);
    answerGate(log(), pendingGate(log())!.gateId, 'skip');
    expect((await moved).content).toBe(skippedCallResult());
    expect(editor().gridState).toBe(open);
    expect(editor().commandExecutor!.historyDepth()).toBe(1);
    caller.leave();
    await settle();
  });

  spec('ASST-109', 'ends the job at a stop, answers the waiting calls and keeps the edits made', async () => {
    const live = runner('checkpoint');
    const caller = live.outside(CALLER);
    await caller.host.call('place_object', plant(3));
    // A wide edit is asked about under checkpoint oversight, and a second call waits behind it.
    const wide = caller.host.call('clear_area', { x1: 0, y1: 0, x2: 19, y2: 19 });
    const behind = caller.host.call('place_object', plant(8));
    await settle();
    expect(pendingGate(log())).toBeDefined();
    live.stop();
    const answers = await Promise.all([wide, behind]);
    expect(answers.map((answer) => answer.isError)).toEqual([true, true]);
    expect(answers[0]!.content).toContain('The user stopped');
    expect(answers[0]!.content.startsWith('Not run:'), 'the call the user was asked about is not said to have not run').toBe(false);
    expect(answers[1]!.content).toMatch(/^Not run: The user stopped/);
    await settle();
    expect(live.active()).toBe(false);
    const view = deriveView(log());
    expect(view.held, 'nobody is left to continue it, so it is not held').toBeFalsy();
    expect(lastJob()).toMatchObject({ outcome: 'aborted' });
    expect(trees(), 'the edit made before the stop stays').toBe(1);
    caller.leave();
  });

  spec('ASST-108', 'puts no text check before an outside job: its order is the app\'s own sentence, and a check that refuses everything stops nothing', async () => {
    check.refuses = true;
    check.asked = 0;
    try {
      const live = runner('yolo');
      const caller = live.outside(CALLER);
      expect((await caller.host.call('place_object', plant(3))).isError).toBe(false);
      expect(trees()).toBe(1);
      expect(check.asked, 'no typed text is in the job to check').toBe(0);
      expect(eventsOf(log()).filter((e) => e.kind === 'order'), 'one job, not one begun again and again').toHaveLength(1);
      caller.leave();
      await settle();
    } finally {
      check.refuses = false;
    }
  });

  spec('ASST-113', 'answers a call the agent host withdrew while the user was being asked in words of its own, never as the user\'s stop', async () => {
    const live = runner('strict');
    const caller = live.outside(CALLER);
    const withdrawn = new AbortController();
    const asked = caller.host.call('place_object', plant(3), withdrawn.signal);
    const behind = caller.host.call('place_object', plant(8));
    await settle();
    expect(pendingGate(log()), 'the user is asked about the first call').toBeDefined();
    withdrawn.abort();
    const [first, second] = await Promise.all([asked, behind]);
    for (const answer of [first, second]) {
      expect(answer.isError).toBe(true);
      expect(answer.content).toContain('withdrawn');
      expect(answer.content).not.toContain('The user stopped');
    }
    expect(second.content.startsWith('Not run:'), 'the call behind it never ran').toBe(true);
    expect(first.content.startsWith('Not run:'), 'the held call may have run, so it is not said to have not').toBe(false);
    await settle();
    expect(lastJob()).toMatchObject({ outcome: 'aborted' });
    expect(trees()).toBe(0);
    caller.leave();
  });

  spec('ASST-110', 'refuses a call from outside while the in-app assistant has a job, running or paused', async () => {
    const live = runner('strict', [{ events: [{ t: 'done', stop: 'tool-calls', final: [{ callId: 'c1', name: 'place_object', args: plant(3), rawArgs: JSON.stringify(plant(3)) }] }] }]);
    live.send('plant a tree');
    await settle();
    expect(pendingGate(log()), 'the in-app job waits on its question').toBeDefined();
    const caller = live.outside(CALLER);
    const refused = await caller.host.call('place_object', plant(8));
    expect(refused).toEqual({ content: seatTaken(), isError: true });
    live.stop();
    await settle();
    expect(deriveView(log()).held, 'the in-app job is paused').toBeTruthy();
    expect(await caller.host.call('place_object', plant(8))).toEqual({ content: seatTaken(), isError: true });
    expect(eventsOf(log()).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(trees()).toBe(0);
  });

  spec('ASST-125', 'refuses a call while another tab has the map, and ends the agent\'s running job as that tab takes it', async () => {
    let taken = false;
    const live = runner('yolo', [], () => taken);
    const caller = live.outside(CALLER);
    expect((await caller.host.call('place_object', plant(3))).isError).toBe(false);
    expect(live.active()).toBe(true);
    const waiting = caller.host.call('place_object', plant(8));
    taken = true;
    live.stop(MAP_TAKEN);
    await live.settled();
    expect(lastJob()).toMatchObject({ outside: CALLER, outcome: 'aborted', stoppedBy: 'map-taken' });
    expect(deriveView(log()).held, 'nobody is left to continue it').toBeUndefined();
    const cut = await waiting;
    expect(cut.isError).toBe(true);
    expect(cut.content).toContain('another PetitMaker tab');
    const planted = trees();

    const refused = await caller.host.call('place_object', plant(12));
    expect(refused).toMatchObject({ isError: true, content: mapOpenElsewhere() });
    expect(trees()).toBe(planted);
    expect(eventsOf(log()).filter((e) => e.kind === 'order'), 'no job begins on a map nothing saves').toHaveLength(1);

    taken = false;
    expect((await caller.host.call('place_object', plant(12))).isError).toBe(false);
    expect(trees()).toBe(planted + 1);
  });

  spec('ASST-110', 'takes no typed words while an outside agent\'s job runs, and hands them back', async () => {
    const live = runner('yolo', [{ events: [{ t: 'text', delta: 'never asked' }, { t: 'done', stop: 'stop' }] }]);
    const caller = live.outside(CALLER);
    await caller.host.call('place_object', plant(3));
    const before = kinds();
    live.send('build a plaza');
    await settle();
    expect(kinds(), 'nothing is filed').toEqual(before);
    expect(useAgentSession.getState().takeReturnedNotes()).toBe('build a plaza');
    caller.leave();
    await settle();
    live.send('build a plaza');
    await settle();
    expect(eventsOf(log()).filter((e) => e.kind === 'order'), 'once the outside job has ended an order is taken').toHaveLength(2);
  });

  spec('ASST-101', 'offers the live page\'s tools without the loop\'s own, and begins no job for a name it does not offer', async () => {
    const caller = runner('yolo').outside(CALLER);
    const names = (await caller.host.tools()).map((tool) => tool.name);
    expect(names).toContain('place_object');
    expect(names).toContain('list_app_actions');
    expect(names).not.toContain('update_plan');
    expect(names).not.toContain('delegate_task');
    expect(await caller.host.call('update_plan', {})).toEqual({ content: unknownTool('update_plan'), isError: true });
    expect(kinds()).toEqual([]);
  });
});
