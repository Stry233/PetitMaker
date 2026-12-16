import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { createExecutor } from '../../../agent/exec/executor';
import { wireSchemas } from '../../../agent/tools';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { answerGate, pendingGate } from '../../../agent/core/loop/input/gates';
import { runJob } from '../../../agent/core/loop/loop';
import { deriveView } from '../../../agent/core/view/project-view';
import { planDeclined, planRequired } from '../../../agent/core/loop/request/nudges';
import type { SessionEvent, Oversight } from '../../../agent/core/types';

const s = () => useEditorStore.getState();

type ToolResult = Extract<SessionEvent, { kind: 'toolResult' }>;

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

const toolTurn = (calls: { callId: string; name: string; args: Record<string, unknown> }[]): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: calls.map((c) => ({ ...c, rawArgs: JSON.stringify(c.args) })) }] });
const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });

const plan = (callId: string, ...labels: string[]) => ({ callId, name: 'update_plan', args: { stages: labels.map((label) => ({ label })) } });
const hill = (callId: string, x = 4) => ({ callId, name: 'draw_area', args: { x, y: 4, reads_as: 'a hill', rows: ['111', '111', '111'] } });
const clear = (callId: string) => ({ callId, name: 'clear_area', args: { x1: 4, y1: 4, x2: 6, y2: 6 } });
const read = (callId: string) => ({ callId, name: 'inspect_region', args: { x1: 0, y1: 0, x2: 9, y2: 9 } });
const zone = (callId: string) => ({ callId, name: 'set_annotation', args: { tag: 'homes', shapes: [{ type: 'rect', x1: 2, y1: 2, x2: 12, y2: 12 }] } });

beforeEach(() => {
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
});

/** A job on the open map under `oversight`, ordered on `log` and run up to its first wait. */
async function start(turns: ScriptedTurn[], oversight: Oversight = 'checkpoint', log: SessionLog = createLog()) {
  const deps = makeToolDeps({ vision: false, session: agentSessionPort });
  const adapter = createScriptedAdapter(turns);
  append(log, { kind: 'order', text: 'Plan a hill, then build it', mapContext: '' });
  const done = runJob(log, {
    adapter, model: 'scripted-model', system: 'system', tools: wireSchemas(), executor: createExecutor(deps),
    oversight, sameModel: true, signal: new AbortController().signal, undoStackSize: () => s().commandExecutor!.historyDepth(), sleep: async () => {},
  });
  await flush();
  return {
    log, adapter, done,
    raised: (x = 5) => s().gridState!.cells[5]![x]!.terrain !== null,
    annotations: () => s().gridState!.annotations?.items.length ?? 0,
  };
}

const resultOf = (log: SessionLog, callId: string): ToolResult | undefined =>
  eventsOf(log).find((e): e is ToolResult => e.kind === 'toolResult' && e.callId === callId);
const plansFiled = (log: SessionLog): number => eventsOf(log).filter((e) => e.kind === 'plan').length;
const sent = (adapter: { requests: { messages: unknown }[] }, turn: number): string => JSON.stringify(adapter.requests[turn]?.messages);

describe('a declined plan', () => {
  spec('ASST-83', 'holds every edit until a new plan is approved, while reads still run', async () => {
    const job = await start([
      toolTurn([plan('p1', 'Raise the hill', 'Plant it')]),
      toolTurn([hill('e1'), read('r1')]),
      toolTurn([plan('p2', 'Raise a lower hill')]),
      toolTurn([hill('e2')]),
      textTurn('The hill is raised.'),
    ]);
    answerGate(job.log, pendingGate(job.log)!.gateId, 'skip');
    await flush();

    expect(sent(job.adapter, 1)).toContain(JSON.stringify(planDeclined()).slice(1, -1));
    expect(resultOf(job.log, 'e1')).toMatchObject({ isError: true, content: planRequired() });
    // The held edit reads as declined in the record, never as a step that failed.
    expect(deriveView(job.log).current?.ops.find((op) => op.callId === 'e1')?.status).toBe('skipped');
    expect(resultOf(job.log, 'r1')).toMatchObject({ isError: false });
    expect(job.raised()).toBe(false);
    expect(plansFiled(job.log)).toBe(0);

    expect(pendingGate(job.log)).toMatchObject({ scope: 'plan', callId: 'p2' });
    answerGate(job.log, pendingGate(job.log)!.gateId, 'allow');
    expect(await job.done).toBe('done');
    // The same edit, called again once the plan stands, runs.
    expect(resultOf(job.log, 'e2')).toMatchObject({ isError: false });
    expect(job.raised()).toBe(true);
  });

  spec('ASST-83', 'words typed at the plan decline it and reach the assistant as guidance for the next plan', async () => {
    const job = await start([
      toolTurn([plan('p1', 'Raise the hill')]),
      toolTurn([hill('e1')]),
      textTurn('Waiting for a plan.'),
    ]);
    answerGate(job.log, pendingGate(job.log)!.gateId, 'words', 'keep the hill low');
    expect(await job.done).toBe('done');

    expect(sent(job.adapter, 1)).toContain(JSON.stringify(planDeclined()).slice(1, -1));
    expect(sent(job.adapter, 1)).toContain('keep the hill low');
    expect(resultOf(job.log, 'e1')).toMatchObject({ isError: true, content: planRequired() });
    expect(job.raised()).toBe(false);
  });

  spec('ASST-83', 'leaves the plan layout free to be drawn again before the next plan is filed', async () => {
    const job = await start([
      toolTurn([plan('p1', 'Raise the hill')]),
      toolTurn([zone('z1')]),
      textTurn('Waiting for a plan.'),
    ]);
    answerGate(job.log, pendingGate(job.log)!.gateId, 'skip');
    expect(await job.done).toBe('done');

    expect(resultOf(job.log, 'z1')).toMatchObject({ isError: false });
    expect(job.annotations()).toBe(1);
  });

  spec('ASST-83', 'does not count against the plans a job may file', async () => {
    const job = await start([
      toolTurn([plan('p1', 'Raise the hill')]),
      toolTurn([plan('p2', 'Raise a lower hill')]),
      toolTurn([plan('p3', 'Raise a wide hill')]),
      toolTurn([plan('p4', 'Raise a wide hill', 'Plant it')]),
      toolTurn([hill('e1')]),
      textTurn('The hill is raised.'),
    ]);
    for (const answer of ['skip', 'skip', 'allow', 'allow'] as const) {
      answerGate(job.log, pendingGate(job.log)!.gateId, answer);
      await flush();
    }
    expect(await job.done).toBe('done');

    expect(plansFiled(job.log)).toBe(2);
    expect(job.raised()).toBe(true);
  });

  spec('ASST-83', 'is never asked under Autopilot, where a filed plan stands at once', async () => {
    const job = await start([toolTurn([plan('p1', 'Raise the hill')]), toolTurn([hill('e1')]), textTurn('The hill is raised.')], 'yolo');
    expect(await job.done).toBe('done');

    expect(eventsOf(job.log).some((e) => e.kind === 'gateAsked')).toBe(false);
    expect(job.raised()).toBe(true);
  });
});

describe('approving the rest of a job', () => {
  const asked = (log: SessionLog): number => eventsOf(log).filter((e) => e.kind === 'gateAsked').length;

  spec('ASST-76', 'under Strict lets every later edit of the job run without asking, and the next order asks again', async () => {
    const turns = [toolTurn([hill('e1')]), toolTurn([hill('e2', 14)]), textTurn('Two hills are raised.'), textTurn('Two hills are raised.')];
    const job = await start(turns, 'strict');
    const open = deriveView(job.log);
    expect(open.current?.asks[0]).toMatchObject({ gateId: open.gates![0]!.gateId, offersRest: true });

    answerGate(job.log, open.gates![0]!.gateId, 'allow-rest');
    expect(await job.done).toBe('done');
    expect(asked(job.log)).toBe(1);
    expect(job.raised(5) && job.raised(15)).toBe(true);
    expect(deriveView(job.log).jobs[0]!.asks[0]?.verdict).toBe('approved-rest');

    const next = await start([toolTurn([hill('e3', 22)]), textTurn('A third hill is raised.')], 'strict', job.log);
    expect(asked(next.log)).toBe(2);
    expect(next.raised(23)).toBe(false);
  });

  spec('ASST-76', 'is offered on a question about an edit under Strict, and not on a plan or under Checkpoint', async () => {
    const strictPlan = await start([toolTurn([plan('p1', 'Raise the hill')])], 'strict');
    expect(deriveView(strictPlan.log).current?.asks[0]).toMatchObject({ scope: 'plan' });
    expect(deriveView(strictPlan.log).current?.asks[0]?.offersRest).toBeUndefined();

    const checkpoint = await start([toolTurn([clear('c1')])], 'checkpoint');
    expect(deriveView(checkpoint.log).current?.asks[0]).toMatchObject({ scope: 'tool' });
    expect(deriveView(checkpoint.log).current?.asks[0]?.offersRest).toBeUndefined();
  });
});
