/** A step of several calls that a reload cut is never run again from its first call. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter } from '../../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf, type SessionLog } from '../../../../agent/core/log';
import { runJob, type LoopDeps } from '../../../../agent/core/loop/loop';

const SCRIPT = { kind: 'tool' as const, callId: 's1', name: 'run_script', input: { code: 'raise(); pave();' }, argsDone: true };

function deps(ran: string[], turns: Parameters<typeof createScriptedAdapter>[0]): LoopDeps & { adapter: ReturnType<typeof createScriptedAdapter> } {
  return {
    adapter: createScriptedAdapter(turns), model: 'scripted-model', system: 'system prompt',
    tools: [{ name: 'run_script', description: '', parameters: {} }],
    executor: {
      async execute(call) { ran.push(call.callId); return { content: 'ok', isError: false }; },
      facts: { ...stubFacts(['run_script']), nests: (name) => name === 'run_script' }, describe: (c) => c.name,
    },
    oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
  };
}

/** A log as storage gives it back: a script's turn with no result, stopped by the reload and continued. */
function restored(asked: boolean): SessionLog {
  const log = createLog(() => 1);
  append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
  const turn = append(log, { kind: 'assistant', parts: [SCRIPT], stop: 'tool-calls' });
  if (asked) append(log, { kind: 'gateAsked', gateId: 'g1', scope: 'tool', callId: 's1', turnSeq: turn.seq, summary: 'Raise the ground', call: { name: 'paint_terrain', input: {} } });
  append(log, { kind: 'paused', by: 'reload' });
  append(log, { kind: 'resumed' });
  return log;
}

describe('a script the reload cut', () => {
  it.each([[true, 'while it waited on a question'], [false, 'while it ran']])(
    '[ASST-12] is answered as interrupted when the job is continued, never run again (%s: %s)', async (asked) => {
      const ran: string[] = [];
      const log = restored(asked);
      const loop = deps(ran, [{ events: [{ t: 'text', delta: 'Shall I look at what stands?' }, { t: 'done', stop: 'stop' }] }]);

      expect(await runJob(log, loop)).toBe('done');
      expect(ran).toEqual([]);
      expect(eventsOf(log).find((e) => e.kind === 'toolResult')).toMatchObject({ callId: 's1', isError: true, detail: { loopNote: true, halted: 'stopped' } });
      expect(loop.adapter.requests).toHaveLength(1);
    });

  it('[ASST-12] runs when the stop came before it started on this page', async () => {
    const ran: string[] = [];
    const controller = new AbortController();
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
    const turns = [
      { events: [{ t: 'done' as const, stop: 'tool-calls' as const, final: [
        { callId: 'r1', name: 'inspect_region', args: {}, rawArgs: '{}' },
        { callId: 's1', name: 'run_script', args: SCRIPT.input, rawArgs: JSON.stringify(SCRIPT.input) },
      ] }] },
      { events: [{ t: 'text' as const, delta: 'Built. Anything else?' }, { t: 'done' as const, stop: 'stop' as const }] },
    ];
    const first = deps(ran, turns);
    // The stop arrives while the read before the script runs.
    first.executor.execute = async (call) => { ran.push(call.callId); controller.abort(); return { content: 'ok', isError: false }; };
    expect(await runJob(log, { ...first, signal: controller.signal })).toBe('paused');
    expect(ran).toEqual(['r1']);

    append(log, { kind: 'resumed' });
    const second = deps(ran, []);
    expect(await runJob(log, { ...second, adapter: first.adapter })).toBe('done');
    expect(ran).toEqual(['r1', 's1']);
  });
});
