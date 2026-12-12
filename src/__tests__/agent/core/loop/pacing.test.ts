/** A provider's rate limit spaces the requests that follow it, for as long as it says something of the provider's budget. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter, type ScriptedTurn } from '../../../_support/agent/scripted-adapter';
import { append, createLog } from '../../../../agent/core/log';
import { runJob } from '../../../../agent/core/loop/loop';

const read = (callId: string): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: 'inspect_region', args: {}, rawArgs: '{}' }] }] });
const close: ScriptedTurn = { events: [{ t: 'text', delta: 'Looked. Anything else?' }, { t: 'done', stop: 'stop' }] };
const limited: ScriptedTurn = { error: { cls: 'rate-limit', detail: 'slow down', retryAfterMs: 10_000 } };

/** A session on a clock that only its own waits advance. */
function session(turns: ScriptedTurn[]) {
  const clock = { now: 0 };
  const waits: number[] = [];
  const log = createLog(() => clock.now);
  const adapter = createScriptedAdapter(turns);
  const order = async (text: string): Promise<number[]> => {
    waits.length = 0;
    append(log, { kind: 'order', text, mapContext: '' });
    await runJob(log, {
      adapter, model: 'scripted-model', system: 'system prompt', tools: [],
      executor: { async execute() { return { content: 'ok', isError: false }; }, facts: stubFacts(), describe: (c) => c.name },
      oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0,
      sleep: async (ms) => { waits.push(ms); clock.now += ms; },
    });
    return [...waits];
  };
  return { clock, order };
}

describe('the pace kept after a rate limit', () => {
  it('[ASST-92] spaces the turns that follow the limit, in its job and in the next', async () => {
    const s = session([limited, read('a'), read('b'), close, read('c'), close]);
    expect(await s.order('look around'), 'the retry, then a gap before each later turn').toEqual([10_000, 10_000, 10_000]);
    expect(await s.order('look again')).toEqual([10_000, 10_000]);
  });

  it('[ASST-92] is dropped once the limit is ten minutes old', async () => {
    const s = session([limited, read('a'), close, read('b'), read('c'), close]);
    await s.order('look around');
    s.clock.now += 11 * 60_000;
    expect(await s.order('look again')).toEqual([]);
  });
});
