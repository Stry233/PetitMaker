/** A call whose arguments the provider did not finish is never run on the part that arrived. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter } from '../../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf } from '../../../../agent/core/log';
import { runJob } from '../../../../agent/core/loop/loop';
import { deriveView } from '../../../../agent/core/view/project-view';

const CUT = '{"code":"raise(R(1,1,5,5),1);\\npave(R(2,2,4,4));\\nplant(R(6,6,9';

describe('a call whose arguments stop mid-value', () => {
  it('[ASST-93] is not run, and the model is asked to send it again', async () => {
    const ran: string[] = [];
    const adapter = createScriptedAdapter([
      { events: [
        { t: 'tool-start', callId: 'c1', name: 'run_script' },
        { t: 'tool-args', callId: 'c1', delta: CUT },
        { t: 'done', stop: 'tool-calls', final: [{ callId: 'c1', name: 'run_script', rawArgs: CUT }] },
      ] },
      { events: [{ t: 'text', delta: 'Shall I send it again?' }, { t: 'done', stop: 'stop' }] },
    ]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
    await runJob(log, {
      adapter, model: 'scripted-model', system: 'system prompt',
      tools: [{ name: 'run_script', description: '', parameters: {} }],
      executor: { async execute(call) { ran.push(call.callId); return { content: 'ok', isError: false }; }, facts: stubFacts(['run_script']), describe: (c) => c.name },
      oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
    });

    expect(ran).toEqual([]);
    const result = eventsOf(log).find((e) => e.kind === 'toolResult');
    expect(result).toMatchObject({ callId: 'c1', isError: true, detail: { loopNote: true } });
    expect(deriveView(log).jobs[0]!.ops[0], 'the panel still shows what arrived of the call').toMatchObject({ callId: 'c1' });
  });
});
