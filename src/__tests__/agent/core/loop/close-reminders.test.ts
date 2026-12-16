/** The loop asks the model once more before a job ends only where the extra request can change the ending. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter, type ScriptedTurn } from '../../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf } from '../../../../agent/core/log';
import { runJob, type ExecutedResult } from '../../../../agent/core/loop/loop';
import { unfiledSketchNudge } from '../../../../agent/core/loop/request/nudges';
import { PROTOCOL } from '../../../../agent/core/protocol';

const call = (callId: string, name: string): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name, args: {}, rawArgs: '{}' }] }] });
const say = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });

const TOOLS = ['inspect_region', 'paint_terrain', 'set_annotation', PROTOCOL.plan];

async function run(turns: ScriptedTurn[], answers: Record<string, ExecutedResult> = {}): Promise<{ requests: number; reminders: string[] }> {
  const adapter = createScriptedAdapter(turns);
  const log = createLog(() => 1);
  append(log, { kind: 'order', text: 'an order', mapContext: '' });
  await runJob(log, {
    adapter, model: 'scripted-model', system: 'system prompt',
    tools: TOOLS.map((name) => ({ name, description: '', parameters: {} })),
    executor: {
      async execute(c) { return answers[c.name] ?? { content: 'ok', isError: false }; },
      facts: stubFacts(['paint_terrain', 'set_annotation']), describe: (c) => c.name,
    },
    oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
  });
  return { requests: adapter.requests.length, reminders: eventsOf(log).flatMap((e) => (e.kind === 'systemNote' ? [e.note] : [])) };
}

describe('the reminder that no edit landed', () => {
  it('[ASST-57] is not sent to a job that answered in words and tried no edit', async () => {
    expect(await run([say('A village needs a square and a few homes.')])).toEqual({ requests: 1, reminders: [] });
    expect(await run([call('r', 'inspect_region'), say('There are fourteen trees.')])).toEqual({ requests: 2, reminders: [] });
  });

  it('[ASST-57] is sent once to a job whose edits all failed', async () => {
    const refused = { paint_terrain: { content: 'refused', isError: true } };
    expect(await run([call('w', 'paint_terrain'), say('The pond is in.'), say('The pond could not be laid.')], refused))
      .toEqual({ requests: 3, reminders: ['delivery'] });
  });
});

describe('the reminder that a drawn plan was not filed', () => {
  it('asks for stage labels the user can read, never for zone numbers', () => {
    expect(unfiledSketchNudge(stubFacts().guides)).not.toMatch(/zone numbers?/i);
  });

  it('[ASST-57] is not sent to a job that edited annotations and closed with a statement', async () => {
    expect(await run([call('a', 'set_annotation'), say('The square is marked.')])).toEqual({ requests: 2, reminders: [] });
  });

  it('[ASST-57] is sent once where the job asks in words whether to build what it drew', async () => {
    expect(await run([call('a', 'set_annotation'), say('The plan is drawn. Shall I build it?'), say('Shall I build it?')]))
      .toEqual({ requests: 3, reminders: ['plan-sketch'] });
  });
});
