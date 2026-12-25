// @vitest-environment jsdom
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { createExecutor } from '../../../agent/exec/executor';
import { jobLoopDeps } from '../../../agent/exec/job-deps';
import { wireSchemas } from '../../../agent/tools';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { answerGate, pendingGate } from '../../../agent/core/loop/input/gates';
import { ASK_LIMITS } from '../../../agent/core/loop/input/ask';
import { PROTOCOL } from '../../../agent/core/protocol';
import { runJob } from '../../../agent/core/loop/loop';
import { deriveView } from '../../../agent/core/view/project-view';
import { loadLog, saveLog } from '../../../agent/session/persist';
import { composerRoute, submitComposer } from '../../../agent/core/loop/input/composer-routing';
import type { SessionEvent, Oversight } from '../../../agent/core/types';
import { atOnce } from '../../_support/at-once';

const s = () => useEditorStore.getState();

type ToolResult = Extract<SessionEvent, { kind: 'toolResult' }>;

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

const toolTurn = (calls: { callId: string; name: string; args: Record<string, unknown> }[]): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: calls.map((c) => ({ ...c, rawArgs: JSON.stringify(c.args) })) }] });
const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });

interface Asked { question: string; options: string[] }
const STYLE: Asked = { question: 'Which style should the village take?', options: ['Fishing harbour', 'Hill hamlet', 'Garden town'] };
const SIZE: Asked = { question: 'How large should it be?', options: ['A few homes', 'A whole quarter'] };
const WATER: Asked = { question: 'Should a stream run through it?', options: ['Yes', 'No'] };

const ask = (callId: string, ...questions: Asked[]) => ({ callId, name: PROTOCOL.ask, args: { questions } });
const hill = (callId: string) => ({ callId, name: 'draw_area', args: { x: 4, y: 4, reads_as: 'a hill', rows: ['111', '111', '111'] } });

beforeEach(() => {
  localStorage.clear();
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
});

interface Started { log: SessionLog; adapter: ReturnType<typeof createScriptedAdapter>; done: Promise<string>; stop(): void }

/** A job on the open map, ordered on `log` unless it holds one already, and run up to its first wait. */
async function start(
  turns: ScriptedTurn[] | ReturnType<typeof createScriptedAdapter>,
  opts: { oversight?: Oversight; log?: SessionLog; screen?: (text: string) => Promise<string | null> } = {},
): Promise<Started> {
  const log = opts.log ?? createLog();
  const deps = makeToolDeps({ vision: false, session: agentSessionPort });
  const adapter = Array.isArray(turns) ? createScriptedAdapter(turns) : turns;
  if (!opts.log) append(log, { kind: 'order', text: 'Build a village', mapContext: '' });
  const controller = new AbortController();
  const done = runJob(log, {
    adapter, model: 'scripted-model', system: 'system', tools: wireSchemas(), executor: createExecutor(deps),
    oversight: opts.oversight ?? 'checkpoint', sameModel: true, signal: controller.signal,
    undoStackSize: () => s().commandExecutor!.historyDepth(), sleep: async () => {},
    ...(opts.screen ? { screen: opts.screen } : {}),
  });
  await flush();
  return { log, adapter, done, stop: () => controller.abort() };
}

const resultOf = (log: SessionLog, callId: string): ToolResult | undefined =>
  eventsOf(log).find((e): e is ToolResult => e.kind === 'toolResult' && e.callId === callId);
const questionsAsked = (log: SessionLog): number => eventsOf(log).filter((e) => e.kind === 'gateAsked' && e.scope === 'ask').length;
const sent = (adapter: { requests: { messages: unknown }[] }, turn: number): string => JSON.stringify(adapter.requests[turn]?.messages);
const pick = (log: SessionLog, words: string): void => answerGate(log, pendingGate(log)!.gateId, 'words', words);

describe('questions before building', () => {
  spec('ASST-74', 'a question waits in the same job, and the answer picked returns to the model as the answer to its call', async () => {
    const job = await start([toolTurn([ask('a1', STYLE)]), textTurn('The harbour is built.')]);

    const waiting = deriveView(job.log);
    expect(waiting.phase).toBe('gated');
    expect(waiting.gates).toHaveLength(1);
    expect(waiting.current?.asks[0]).toMatchObject({ scope: 'ask', summary: STYLE.question, quickAnswers: STYLE.options });
    expect(job.adapter.requests, 'the model is asked nothing while the question waits').toHaveLength(1);

    pick(job.log, 'Fishing harbour');
    expect(await job.done).toBe('done');

    expect(resultOf(job.log, 'a1')).toMatchObject({ isError: false });
    expect(resultOf(job.log, 'a1')!.content).toContain('Fishing harbour');
    expect(sent(job.adapter, 1)).toContain(STYLE.question);
    expect(sent(job.adapter, 1)).toContain('Fishing harbour');
    const view = deriveView(job.log);
    expect(view.jobs, 'one job, before the question and after').toHaveLength(1);
    expect(view.jobs[0]!.asks).toEqual([expect.objectContaining({ summary: STYLE.question, verdict: 'words', words: 'Fishing harbour', answeredBy: 'quick' })]);
    expect(view.jobs[0]!.kind, 'asking is no edit').not.toBe('build');
  });

  spec('ASST-74', 'three questions stand together, oldest first, and words typed in the field answer the oldest', async () => {
    const job = await start([toolTurn([ask('a1', STYLE, SIZE, WATER)]), textTurn('Built.')]);

    expect(deriveView(job.log).gates?.map((gate) => gate.summary)).toEqual([STYLE.question, SIZE.question, WATER.question]);
    expect(composerRoute(deriveView(job.log).phase)).toBe('gate-words');

    submitComposer(job.log, deriveView(job.log).phase, 'Something like a mountain inn town');
    await flush();
    expect(deriveView(job.log).gates?.map((gate) => gate.summary)).toEqual([SIZE.question, WATER.question]);
    expect(job.adapter.requests, 'the model waits for every answer').toHaveLength(1);
    pick(job.log, 'A few homes');
    await flush();
    pick(job.log, 'No');
    expect(await job.done).toBe('done');

    const result = resultOf(job.log, 'a1')!.content;
    expect(result).toContain('Something like a mountain inn town');
    expect(result.indexOf(STYLE.question)).toBeLessThan(result.indexOf(SIZE.question));
    expect(result.indexOf(SIZE.question)).toBeLessThan(result.indexOf(WATER.question));
    expect(sent(job.adapter, 1).match(/mountain inn town/g), 'typed words reach the model once, in the result').toHaveLength(1);
    expect(deriveView(job.log).jobs[0]!.asks.map((a) => [a.answeredBy, a.words])).toEqual([
      ['typed', 'Something like a mountain inn town'], ['quick', 'A few homes'], ['quick', 'No'],
    ]);
  });

  spec('ASST-74', 'a typed answer the text check refuses never reaches the model, and its question reads as left to the assistant', async () => {
    const screen = async (text: string) => (text.includes('forbidden') ? 'That text cannot be sent.' : null);
    const job = await start([toolTurn([ask('a1', STYLE, SIZE)]), textTurn('Built.')], { screen });

    submitComposer(job.log, deriveView(job.log).phase, 'forbidden words');
    await flush();
    pick(job.log, 'A whole quarter');
    expect(await job.done).toBe('done');

    expect(sent(job.adapter, 1)).not.toContain('forbidden words');
    expect(sent(job.adapter, 1)).toContain('A whole quarter');
    expect(resultOf(job.log, 'a1')).toMatchObject({ isError: false });
    const [style, size] = deriveView(job.log).jobs[0]!.asks;
    expect(style).toMatchObject({ verdict: 'declined' });
    expect(style!.words).toBeUndefined();
    expect(size).toMatchObject({ verdict: 'words', words: 'A whole quarter' });
    expect(deriveView(job.log).jobs[0]!.refusals).toEqual(['That text cannot be sent.']);
  });

  spec('ASST-74', 'refuses more questions or options than the limits, in words the model reads, and asks nothing', async () => {
    const four = [STYLE, SIZE, WATER, { question: 'Which season?', options: ['Spring', 'Autumn'] }];
    const one = { question: 'Paved or not?', options: ['Paved'] };
    const five = { question: 'Which roof?', options: ['Red', 'Blue', 'Green', 'Grey', 'Straw'] };
    const job = await start([
      toolTurn([ask('many', ...four)]), toolTurn([ask('one', one)]), toolTurn([ask('five', five)]),
      toolTurn([{ callId: 'none', name: PROTOCOL.ask, args: {} }]), textTurn('Decided alone.'),
    ]);

    expect(await job.done).toBe('done');
    expect(questionsAsked(job.log)).toBe(0);
    for (const callId of ['many', 'one', 'five', 'none']) {
      const result = resultOf(job.log, callId)!;
      expect(result.isError, callId).toBe(true);
      expect(result.content, callId).toContain(String(ASK_LIMITS.questions));
      expect(result.content, callId).toContain(String(ASK_LIMITS.maxOptions));
    }
    expect(sent(job.adapter, 1)).toContain(resultOf(job.log, 'many')!.content.slice(0, 40));
  });

  spec('ASST-74', 'asks once a job: a second round is refused and the assistant is told to decide and to say what it assumed', async () => {
    const job = await start([toolTurn([ask('a1', STYLE), ask('a2', SIZE)]), toolTurn([ask('a3', WATER)]), textTurn('Built.')]);

    pick(job.log, 'Hill hamlet');
    expect(await job.done).toBe('done');

    expect(questionsAsked(job.log)).toBe(1);
    for (const callId of ['a2', 'a3']) {
      expect(resultOf(job.log, callId)).toMatchObject({ isError: true });
      expect(resultOf(job.log, callId)!.content).toMatch(/decide/i);
      expect(resultOf(job.log, callId)!.content).toMatch(/assum/i);
    }
  });

  spec('ASST-74', 'refuses a question once the job has edited the map', async () => {
    const job = await start([toolTurn([hill('e1')]), toolTurn([ask('a1', STYLE)]), textTurn('Built.')]);

    expect(await job.done).toBe('done');
    expect(resultOf(job.log, 'e1')).toMatchObject({ isError: false });
    expect(questionsAsked(job.log)).toBe(0);
    expect(resultOf(job.log, 'a1')).toMatchObject({ isError: true });
    expect(resultOf(job.log, 'a1')!.content).toMatch(/assum/i);
  });

  spec('ASST-74', 'reading the map first leaves the question open to ask', async () => {
    const read = { callId: 'r1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 9, y2: 9 } };
    const job = await start([toolTurn([read]), toolTurn([ask('a1', STYLE)]), textTurn('Built.')]);

    expect(pendingGate(job.log)).toMatchObject({ scope: 'ask', summary: STYLE.question });
    pick(job.log, 'Garden town');
    expect(await job.done).toBe('done');
  });

  spec('ASST-74', 'under Autopilot the assistant is offered no question, and one it puts anyway is refused', async () => {
    const wiring = (oversight: Oversight) => jobLoopDeps({
      toolDeps: makeToolDeps({ vision: false, session: agentSessionPort }), adapter: createScriptedAdapter([]),
      model: 'scripted-model', system: 'system', oversight: () => oversight, signal: new AbortController().signal, log: createLog(),
    });
    const offered = (oversight: Oversight) => wiring(oversight).tools.some((tool) => tool.name === PROTOCOL.ask);
    expect(offered('yolo')).toBe(false);
    expect(offered('checkpoint')).toBe(true);
    expect(offered('strict')).toBe(true);

    const job = await start([toolTurn([ask('a1', STYLE)]), textTurn('Decided alone.')], { oversight: 'yolo' });
    expect(await job.done).toBe('done');
    expect(questionsAsked(job.log)).toBe(0);
    expect(resultOf(job.log, 'a1')).toMatchObject({ isError: true });
    expect(resultOf(job.log, 'a1')!.content).toMatch(/assum/i);
  });

  spec('ASST-74', 'a helper and a district lead are offered no question', () => {
    const names = (opts: { subagent?: boolean; district?: boolean }) => wireSchemas(opts).map((tool) => tool.name);
    expect(names({ subagent: true })).not.toContain(PROTOCOL.ask);
    expect(names({ district: true })).not.toContain(PROTOCOL.ask);
    expect(wireSchemas().map((tool) => tool.name)).toContain(PROTOCOL.ask);
  });

  spec('ASST-74', 'Stop holds the job with its question closed, and continuing asks what was unanswered and keeps what was answered', async () => {
    const job = await start([toolTurn([ask('a1', STYLE, SIZE)]), textTurn('Built.')]);
    pick(job.log, 'Hill hamlet');
    await flush();

    job.stop();
    expect(await job.done).toBe('paused');
    expect(deriveView(job.log)).toMatchObject({ phase: 'stopped', held: { why: 'stopped' } });
    expect(deriveView(job.log).gates).toBeUndefined();
    expect(resultOf(job.log, 'a1')).toBeUndefined();

    append(job.log, { kind: 'resumed' });
    const again = await start(job.adapter, { log: job.log });
    expect(deriveView(again.log).gates?.map((gate) => gate.summary), 'only the unanswered question is asked again').toEqual([SIZE.question]);
    expect(again.adapter.requests, 'the model is not asked again for its questions').toHaveLength(1);
    pick(again.log, 'A few homes');
    expect(await again.done).toBe('done');

    const result = resultOf(again.log, 'a1')!.content;
    expect(result).toContain('Hill hamlet');
    expect(result).toContain('A few homes');
    expect(deriveView(again.log).jobs).toHaveLength(1);
  });

  spec('ASST-74', 'a reload keeps the question: the job comes back held and, continued, asks it again', async () => {
    const job = await start([toolTurn([ask('a1', STYLE)]), textTurn('Built.')]);
    saveLog(job.log);
    job.stop();
    await job.done;

    const { log } = atOnce(loadLog());
    expect(deriveView(log!).held).toEqual({ why: 'stopped', by: 'reload' });
    append(log!, { kind: 'resumed' });
    const again = await start(job.adapter, { log: log! });
    expect(pendingGate(again.log)).toMatchObject({ scope: 'ask', summary: STYLE.question });
    expect(deriveView(again.log).current?.asks.at(-1)).toMatchObject({ quickAnswers: STYLE.options });
    pick(again.log, 'Garden town');
    expect(await again.done).toBe('done');
    expect(resultOf(again.log, 'a1')!.content).toContain('Garden town');
  });

  spec('ASST-74', 'a question left open when its job is ended stands in the record as unanswered', async () => {
    const job = await start([toolTurn([ask('a1', STYLE)])]);
    job.stop();
    await job.done;
    append(job.log, { kind: 'jobEnd', outcome: 'aborted' });

    expect(deriveView(job.log).jobs[0]!.asks).toEqual([expect.objectContaining({ summary: STYLE.question, verdict: 'unanswered' })]);
  });
});
