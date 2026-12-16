import { afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { createExecutor } from '../../../agent/exec/executor';
import { wireSchemas, type AgentToolDeps } from '../../../agent/tools';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { loadScriptEngine } from '../../_support/agent/script-engine';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { answerGate, pendingGate } from '../../../agent/core/loop/input/gates';
import { runJob } from '../../../agent/core/loop/loop';
import { deriveView } from '../../../agent/core/view/project-view';
import { planRequired } from '../../../agent/core/loop/request/nudges';
import { listCommands, runCommand, type Command } from '../../../editor/commands/run';
import type { SessionEvent, Oversight } from '../../../agent/core/types';

const s = () => useEditorStore.getState();

type ToolResult = Extract<SessionEvent, { kind: 'toolResult' }>;
type Asked = Extract<SessionEvent, { kind: 'gateAsked' }>;

async function flush(): Promise<void> {
  for (let i = 0; i < 200; i++) await Promise.resolve();
}

/** Yields whole turns of the event loop until the job stands at a question other than `answered` or has ended:
 *  a module's first load and the script engine answer on later turns, however many a busy machine takes. A job
 *  that reaches neither is a hang, which the test's own limit catches. */
async function reachWait(log: SessionLog, done: Promise<unknown>, answered?: string): Promise<void> {
  let ended = false;
  void done.then(() => { ended = true; }, () => { ended = true; });
  for (;;) {
    await flush();
    const gate = pendingGate(log);
    if (ended || (gate !== undefined && gate.gateId !== answered)) return;
    await new Promise<void>((turn) => { setImmediate(turn); });
  }
}

const toolTurn = (calls: { callId: string; name: string; args: Record<string, unknown> }[]): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: calls.map((c) => ({ ...c, rawArgs: JSON.stringify(c.args) })) }] });
const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });

const script = (callId: string, ...lines: string[]) => ({ callId, name: 'run_script', args: { code: lines.join('\n') } });
const plan = (callId: string, ...labels: string[]) => ({ callId, name: 'update_plan', args: { stages: labels.map((label) => ({ label })) } });

const HILL = (x: number) => ({ x, y: 4, reads_as: 'a hill', rows: ['111', '111', '111'] });
const BOX = { x1: 4, y1: 4, x2: 6, y2: 6 };
const hill = (x = 4) => `tools.draw_area(${JSON.stringify(HILL(x))});`;
const clear = `tools.clear_area(${JSON.stringify(BOX)});`;
const read = 'print(tools.inspect_region({ x1: 0, y1: 0, x2: 9, y2: 9 }).text);';

let stop: AbortController;
beforeAll(loadScriptEngine);

beforeEach(() => {
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
  stop = new AbortController();
});
afterEach(() => { stop.abort(); vi.useRealTimers(); });

const liveDeps = (): AgentToolDeps => makeToolDeps({ vision: false, session: agentSessionPort });

/** A job on the open map under `oversight`, run up to its first wait. */
async function start(turns: ScriptedTurn[], oversight: Oversight, deps: AgentToolDeps = liveDeps()) {
  const log: SessionLog = createLog();
  const adapter = createScriptedAdapter(turns);
  append(log, { kind: 'order', text: 'Build a hill', mapContext: '' });
  const done = runJob(log, {
    adapter, model: 'scripted-model', system: 'system', tools: wireSchemas(), executor: createExecutor(deps),
    oversight, sameModel: true, signal: stop.signal, undoStackSize: () => s().commandExecutor!.historyDepth(), sleep: async () => {},
  });
  await reachWait(log, done);
  return {
    log, adapter, done,
    raised: (x = 5) => s().gridState!.cells[5]![x]!.terrain !== null,
    asked: () => eventsOf(log).filter((e): e is Asked => e.kind === 'gateAsked'),
    answer: async (answer: Parameters<typeof answerGate>[2], words?: string) => {
      const gateId = pendingGate(log)!.gateId;
      answerGate(log, gateId, answer, words);
      await reachWait(log, done, gateId);
    },
  };
}

const resultOf = (log: SessionLog, callId: string): ToolResult | undefined =>
  eventsOf(log).find((e): e is ToolResult => e.kind === 'toolResult' && e.callId === callId);
const stepOf = (log: SessionLog, callId: string) => {
  const view = deriveView(log);
  return [...view.jobs, ...(view.current ? [view.current] : [])].flatMap((job) => job.ops).find((op) => op.callId === callId);
};
const sent = (adapter: { requests: { messages: unknown }[] }, turn: number): string => JSON.stringify(adapter.requests[turn]?.messages);

/** The question a call asks when the assistant makes it on its own. */
async function ownQuestion(call: { name: string; args: Record<string, unknown> }, oversight: Oversight): Promise<string> {
  const job = await start([toolTurn([{ callId: 'own', ...call }])], oversight);
  const summary = pendingGate(job.log)!.summary;
  stop.abort();
  await job.done;
  stop = new AbortController();
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
  return summary;
}

describe('approvals inside a script', () => {
  spec('ASST-16', 'under Checkpoint a script that clears an area asks as that call would on its own, and goes on once allowed', async () => {
    const words = await ownQuestion({ name: 'clear_area', args: BOX }, 'checkpoint');
    const job = await start([toolTurn([script('s1', hill(4), clear, hill(14))]), textTurn('Done.')], 'checkpoint');

    // The edit before it ran unasked; the clearing waits.
    expect(job.raised(5)).toBe(true);
    expect(pendingGate(job.log)).toMatchObject({ scope: 'tool', callId: 's1', summary: words, call: { name: 'clear_area', input: BOX } });
    expect(job.asked()[0]?.offersRest).toBeUndefined();

    await job.answer('allow');
    expect(await job.done).toBe('done');
    expect(job.raised(5)).toBe(false);
    expect(job.raised(15)).toBe(true);
    expect(job.asked()).toHaveLength(1);
  });

  spec('ASST-16', 'under Checkpoint a script takes back what the job built without asking', async () => {
    const job = await start([toolTurn([script('s1', hill(4), 'tools.undo({ steps: 1 });')]), textTurn('Done.')], 'checkpoint');
    expect(await job.done).toBe('done');
    expect(job.asked()).toHaveLength(0);
    expect(job.raised(5)).toBe(false);
  });

  spec('ASST-16', 'under Strict a script asks before it undoes, as before any change', async () => {
    const job = await start([toolTurn([script('s1', hill(4), 'tools.undo({ steps: 1 });')]), textTurn('Done.')], 'strict');
    await job.answer('allow');
    expect(pendingGate(job.log)).toMatchObject({ callId: 's1', call: { name: 'undo' } });
    expect(job.raised(5)).toBe(true);
    await job.answer('allow');
    expect(await job.done).toBe('done');
    expect(job.raised(5)).toBe(false);
  });

  spec('ASST-33', 'under Checkpoint a script asks before an app action that leaves the page', async () => {
    const ran: string[] = [];
    const commands: Command[] = [{
      id: 'probe.outward', effect: 'outward', target: 'app', description: 'An outward probe.', labelKey: 'modal.settings_title', args: [],
      invoke: () => { ran.push('outward'); return 'done'; },
    }];
    const deps: AgentToolDeps = {
      ...liveDeps(),
      listAppActions: () => listCommands(commands),
      runAppAction: (id, args) => runCommand(id, args, undefined, commands),
    };
    const job = await start([toolTurn([script('s1', "tools.run_app_action({ id: 'probe.outward' });")]), textTurn('Done.')], 'checkpoint', deps);
    expect(pendingGate(job.log)).toMatchObject({ callId: 's1', call: { name: 'run_app_action' } });
    expect(ran).toEqual([]);
    await job.answer('allow');
    expect(await job.done).toBe('done');
    expect(ran).toEqual(['outward']);
  });

  spec('ASST-33', 'under Checkpoint every app action of one script that leaves the page asks for itself, waited for or not', async () => {
    const ran: string[] = [];
    const commands: Command[] = [{
      id: 'probe.outward', effect: 'outward', target: 'app', description: 'An outward probe.', labelKey: 'modal.settings_title', args: [],
      invoke: () => { ran.push('outward'); return 'done'; },
    }];
    const deps: AgentToolDeps = {
      ...liveDeps(),
      listAppActions: () => listCommands(commands),
      runAppAction: (id, args) => runCommand(id, args, undefined, commands),
    };
    const code = ["const act = tools.run_app_action;", "for (let i = 0; i < 3; i++) act({ id: 'probe.outward' });"];
    const job = await start([toolTurn([script('s1', ...code)]), textTurn('Done.')], 'checkpoint', deps);
    for (let answered = 0; answered < 3; answered++) {
      expect(pendingGate(job.log)).toMatchObject({ callId: 's1', call: { name: 'run_app_action' } });
      expect(ran).toHaveLength(answered);
      await job.answer('allow');
    }
    expect(await job.done).toBe('done');
    expect(ran).toHaveLength(3);
  });

  spec('ASST-17', 'under Strict each edit inside a script asks for itself in the words that edit gets on its own', async () => {
    const words = await ownQuestion({ name: 'draw_area', args: HILL(4) }, 'strict');
    const job = await start([toolTurn([script('s1', hill(4), hill(14))]), textTurn('Done.')], 'strict');

    expect(pendingGate(job.log)).toMatchObject({ callId: 's1', summary: words, call: { name: 'draw_area', input: HILL(4) } });
    expect(job.raised(5)).toBe(false);
    await job.answer('allow');
    expect(job.raised(5)).toBe(true);
    expect(pendingGate(job.log)).toMatchObject({ callId: 's1', call: { name: 'draw_area', input: HILL(14) } });
    expect(job.raised(15)).toBe(false);
    await job.answer('allow');
    expect(await job.done).toBe('done');
    expect(job.raised(15)).toBe(true);
    expect(job.asked()).toHaveLength(2);
  });

  spec('ASST-77', 'under Strict a script that only reads asks nothing', async () => {
    const job = await start([toolTurn([script('s1', read)]), textTurn('The ground is flat.')], 'strict');
    expect(await job.done).toBe('done');
    expect(job.asked()).toHaveLength(0);
    expect(resultOf(job.log, 's1')).toMatchObject({ isError: false });
  });

  spec('ASST-76', 'approving the rest of the job covers the calls that follow, inside the script and in later ones', async () => {
    const job = await start([toolTurn([script('s1', hill(4), hill(10))]), toolTurn([script('s2', hill(16))]), textTurn('Done.')], 'strict');
    expect(job.asked()[0]?.offersRest).toBe(true);
    await job.answer('allow-rest');
    expect(await job.done).toBe('done');
    expect(job.asked()).toHaveLength(1);
    expect([job.raised(5), job.raised(11), job.raised(17)]).toEqual([true, true, true]);
  });

  spec('ASST-77', 'only an edit allowed at its own question is recorded as one a person approved', async () => {
    const approved = () => s().gridState!.provenance?.session.aiAcceptedCount ?? 0;
    const unasked = await start([toolTurn([script('s1', hill(4))]), textTurn('Done.')], 'yolo');
    expect(await unasked.done).toBe('done');
    expect(approved()).toBe(0);

    const rest = await start([toolTurn([script('s2', hill(10))]), textTurn('Done.')], 'strict');
    await rest.answer('allow-rest');
    expect(await rest.done).toBe('done');
    expect(approved()).toBe(0);

    const asked = await start([toolTurn([script('s3', hill(16))]), textTurn('Done.')], 'strict');
    await asked.answer('allow');
    expect(await asked.done).toBe('done');
    expect(approved()).toBeGreaterThan(0);
  });

  spec('ASST-77', 'a declined call ends the script there: what landed stays, and the assistant is told which call', async () => {
    const job = await start([toolTurn([script('s1', hill(4), hill(10), hill(16))]), textTurn('Stopped at the second hill.')], 'strict');
    await job.answer('allow');
    await job.answer('skip');
    expect(await job.done).toBe('done');

    expect([job.raised(5), job.raised(11), job.raised(17)]).toEqual([true, false, false]);
    expect(job.asked()).toHaveLength(2);
    const result = resultOf(job.log, 's1')!;
    expect(result).toMatchObject({ isError: false, detail: { halted: 'declined' } });
    expect(result.detail?.cells).toBeGreaterThan(0);
    expect(result.content).toContain('the user chose not to run this call (draw_area)');
    expect(result.content).toContain('1 write had landed before it and stay on the map');
    expect(sent(job.adapter, 1)).toContain('the user chose not to run this call (draw_area)');
    // The step keeps what it changed, and both questions stand in the record with their answers.
    expect(stepOf(job.log, 's1')?.status).toBe('ok');
    expect(deriveView(job.log).jobs[0]?.asks.map((ask) => [ask.callId, ask.call?.name, ask.verdict])).toEqual([
      ['s1', 'draw_area', 'approved'], ['s1', 'draw_area', 'declined'],
    ]);
  });

  spec('ASST-77', 'a script whose first edit is declined stands in the record as declined, not as failed', async () => {
    const job = await start([toolTurn([script('s1', hill(4), hill(10))]), textTurn('Nothing was built.')], 'strict');
    await job.answer('skip');
    expect(await job.done).toBe('done');
    expect(job.raised(5)).toBe(false);
    expect(resultOf(job.log, 's1')).toMatchObject({ isError: false, detail: { halted: 'declined', cells: 0 } });
    expect(stepOf(job.log, 's1')?.status).toBe('skipped');
  });

  spec('ASST-77', 'words typed at a question inside a script decline that call and reach the assistant', async () => {
    const job = await start([toolTurn([script('s1', hill(4))]), textTurn('I will move it east.')], 'strict');
    await job.answer('words', 'Put the hill further east');
    expect(await job.done).toBe('done');
    expect(job.raised(5)).toBe(false);
    expect(sent(job.adapter, 1)).toContain('Put the hill further east');
  });

  spec('ASST-83', 'after a declined plan a script still reads the map and each of its edits is refused', async () => {
    const job = await start([
      toolTurn([plan('p1', 'Raise the hill')]),
      toolTurn([script('s1', read, hill(4))]),
      toolTurn([plan('p2', 'Raise a lower hill')]),
      toolTurn([script('s2', hill(4))]),
      textTurn('The hill is raised.'),
    ], 'checkpoint');
    await job.answer('skip');

    const held = resultOf(job.log, 's1')!;
    expect(held.content).toContain(planRequired());
    expect(held.content).toContain('Legend');
    expect(held.detail).toMatchObject({ withheld: true, cells: 0 });
    expect(job.raised(5)).toBe(false);
    expect(stepOf(job.log, 's1')?.status).toBe('skipped');

    expect(pendingGate(job.log)).toMatchObject({ scope: 'plan', callId: 'p2' });
    await job.answer('allow');
    expect(await job.done).toBe('done');
    expect(job.raised(5)).toBe(true);
  });

  spec('ASST-67', 'the wait for an answer counts toward neither the script\'s time nor the job\'s worked time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const job = await start([toolTurn([script('s1', hill(4), hill(10))]), textTurn('Done.')], 'strict');
    await job.answer('allow');
    // The user takes ten minutes over the second question.
    vi.advanceTimersByTime(600_000);
    await flush();
    expect(pendingGate(job.log)).toMatchObject({ callId: 's1' });
    await job.answer('allow');
    expect(await job.done).toBe('done');

    expect([job.raised(5), job.raised(11)]).toEqual([true, true]);
    expect(resultOf(job.log, 's1')).toMatchObject({ isError: false });
    expect(deriveView(job.log).jobs[0]!.worked.ms).toBeLessThan(60_000);
  });

  spec('ASST-77', 'a stop while a script\'s question waits closes the question and holds the job, with what landed kept', async () => {
    const job = await start([toolTurn([script('s1', hill(4), hill(10))]), textTurn('Done.')], 'strict');
    await job.answer('allow');
    expect(pendingGate(job.log)).toMatchObject({ callId: 's1' });

    stop.abort();
    expect(await job.done).toBe('paused');
    const view = deriveView(job.log);
    expect(view.gates ?? []).toHaveLength(0);
    expect(view.held).toMatchObject({ why: 'stopped' });
    expect([job.raised(5), job.raised(11)]).toEqual([true, false]);
    expect(resultOf(job.log, 's1')).toMatchObject({ isError: false, detail: { halted: 'stopped' } });
  });

  spec('ASST-77', 'a stop while a script runs with no question waiting ends it before its next edit, with what landed kept and recorded', async () => {
    // Stop is pressed as soon as the script's first edit is on the map.
    const live = liveDeps();
    const pressed: AgentToolDeps = {
      ...live,
      getExecutor: () => {
        const executor = live.getExecutor();
        if (executor.historyDepth() > 0) stop.abort();
        return executor;
      },
    };
    const job = await start([toolTurn([script('s1', hill(4), hill(10))]), textTurn('Done.')], 'yolo', pressed);

    expect(await job.done).toBe('paused');
    expect(job.asked()).toHaveLength(0);
    expect(deriveView(job.log).held).toMatchObject({ why: 'stopped' });
    expect([job.raised(5), job.raised(11)]).toEqual([true, false]);
    const result = resultOf(job.log, 's1')!;
    expect(result).toMatchObject({ isError: false, detail: { halted: 'stopped' } });
    expect(result.detail?.cells).toBeGreaterThan(0);
    expect(result.content).toContain('the job was stopped before this call ran (draw_area)');
    expect(result.content).toContain('1 write had landed before it and stay on the map');
    expect(stepOf(job.log, 's1')?.status).toBe('ok');
  });
});
