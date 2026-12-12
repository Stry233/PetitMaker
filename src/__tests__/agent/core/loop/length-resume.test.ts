import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { append, createLog } from '../../../../agent/core/log';
import { runJob, type LoopDeps } from '../../../../agent/core/loop/loop';
import { createScriptedAdapter } from '../../../_support/agent/scripted-adapter';
import type { Adapter } from '../../../../agent/core/adapter';

function deps(adapter: Adapter): LoopDeps {
  return {
    model: 'scripted-model',
    system: 'system prompt',
    tools: [],
    executor: { async execute(call) { return { content: `did ${call.name}`, isError: false }; }, facts: stubFacts(), describe: (c) => c.name },
    oversight: 'yolo',
    sameModel: true,
    signal: new AbortController().signal,
    undoStackSize: () => 0,
    sleep: async () => {},
    adapter,
  };
}

const lastNote = (adapter: { requests: { messages: { role: string; text?: string }[] }[] }, i: number): string =>
  adapter.requests[i]!.messages.at(-1)?.text ?? '';

describe('a turn the output limit cuts off', () => {
  it('hands the retry the end of its thinking, so the decisions it reached are not planned again', async () => {
    const plan = 'early musing '.repeat(400) + 'DECIDED: five levels, draw_area at (104,60) with mirror x';
    const adapter = createScriptedAdapter([
      { events: [{ t: 'reasoning', delta: plan }, { t: 'done', stop: 'length' }] },
      { events: [{ t: 'text', delta: 'built' }, { t: 'done', stop: 'stop' }] },
    ]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build terraces', mapContext: '' });
    await runJob(log, deps(adapter));
    const retry = lastNote(adapter, 1);
    expect(retry).toContain('cut off by the output limit');
    expect(retry).toContain('DECIDED: five levels, draw_area at (104,60) with mirror x');
    expect(retry.length).toBeLessThan(plan.length);
  });

  it('adds nothing to a turn that ended normally', async () => {
    const adapter = createScriptedAdapter([
      { events: [{ t: 'reasoning', delta: 'DECIDED: nothing to do' }, { t: 'text', delta: 'done' }, { t: 'done', stop: 'stop' }] },
    ]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'look', mapContext: '' });
    await runJob(log, deps(adapter));
    expect(adapter.requests).toHaveLength(1);
  });
});
