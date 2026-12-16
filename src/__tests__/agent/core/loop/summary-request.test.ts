import { describe, expect, it } from 'vitest';
import { createScriptedAdapter } from '../../../_support/agent/scripted-adapter';
import { compact } from '../../../../agent/core/loop/request/compaction';
import { append, createLog, eventsOf } from '../../../../agent/core/log';

/** One turn that looked at the map, with the picture its result carries. */
function look(log: ReturnType<typeof createLog>, n: number): void {
  append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId: `c${n}`, name: 'view_map', input: {}, argsDone: true }] });
  append(log, { kind: 'toolResult', callId: `c${n}`, name: 'view_map', content: `looked ${n} ${"x".repeat(60_000)}`, isError: false, image: 'data:image/png;base64,AAAA' });
}

describe('the request that asks for a summary of a long job', () => {
  it('[ASST-89] carries no picture of the map', async () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a harbour', mapContext: 'map' });
    for (let n = 1; n <= 4; n++) look(log, n);
    const adapter = createScriptedAdapter([{ events: [{ t: 'text', delta: 'Four looks at the harbour.' }, { t: 'done', stop: 'stop' }] }]);

    const folded = await compact(log, {
      adapter, model: 'scripted-model', budgetTokens: 1_000_000, signal: new AbortController().signal, estimate: (s) => s.length,
    });

    expect(folded).toBe(true);
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'compaction', summary: 'Four looks at the harbour.' });
    const sent = adapter.requests[0]!.messages;
    expect(sent.some((m) => m.role === 'tool'), 'the looks themselves are in the request').toBe(true);
    expect(sent.flatMap((m) => (m.role === 'tool' ? m.results : [])).filter((r) => r.image !== undefined)).toEqual([]);
  });
});
