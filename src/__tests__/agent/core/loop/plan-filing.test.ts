/** A plan is filed and its progress reported whichever of the tool's two arguments a provider leaves empty. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter, type ScriptedTurn } from '../../../_support/agent/scripted-adapter';
import { planProgress } from '../../../../agent/core/loop/job/governor';
import { append, createLog, eventsOf, type SessionLog } from '../../../../agent/core/log';
import { runJob } from '../../../../agent/core/loop/loop';
import { PROTOCOL } from '../../../../agent/core/protocol';

const plan = (callId: string, args: Record<string, unknown>): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: PROTOCOL.plan, args, rawArgs: JSON.stringify(args) }] }] });
const close: ScriptedTurn = { events: [{ t: 'text', delta: 'Planned.' }, { t: 'done', stop: 'stop' }] };

async function run(turns: ScriptedTurn[]): Promise<SessionLog> {
  const log = createLog(() => 1);
  append(log, { kind: 'order', text: 'plan a village', mapContext: '' });
  await runJob(log, {
    adapter: createScriptedAdapter([...turns, close]), model: 'scripted-model', system: 'system prompt',
    tools: [{ name: PROTOCOL.plan, description: '', parameters: {} }],
    executor: { async execute() { return { content: 'ok', isError: false }; }, facts: stubFacts(), describe: (c) => c.name },
    oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
  });
  return log;
}

const results = (log: SessionLog): boolean[] =>
  eventsOf(log).flatMap((e) => (e.kind === 'toolResult' && e.name === PROTOCOL.plan ? [e.isError] : []));
const stages = [{ label: 'ground' }, { label: 'paths' }];

describe('a plan from a provider that fills every argument', () => {
  it.each([null, 0])('[ASST-82] is filed when the progress argument beside its stages is %s', async (completedStages) => {
    const log = await run([plan('p', { stages, completedStages })]);
    expect(results(log)).toEqual([false]);
    expect(planProgress(log)).toMatchObject({ stageCount: 2, current: 0 });
  });

  it.each([[null], [[]]])('[ASST-82] takes a progress report whose stages argument is %j', async (empty) => {
    const log = await run([plan('p', { stages }), plan('q', { stages: empty, completedStages: 1 })]);
    expect(results(log)).toEqual([false, false]);
    expect(planProgress(log)).toMatchObject({ stageCount: 2, current: 1 });
  });

  it('[ASST-82] is filed when a count rides with its stages and no plan stands yet', async () => {
    const log = await run([plan('p', { stages, completedStages: 2 })]);
    expect(results(log)).toEqual([false]);
    expect(planProgress(log)).toMatchObject({ stageCount: 2, current: 0 });
  });

  it('still refuses a call that both files stages and reports stages completed', async () => {
    const log = await run([plan('p', { stages }), plan('q', { stages, completedStages: 1 })]);
    expect(results(log)).toEqual([false, true]);
    expect(planProgress(log)).toMatchObject({ current: 0 });
  });
});
