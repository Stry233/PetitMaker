import { describe, expect, it } from 'vitest';
import { turnCount } from '../../../../agent/core/loop/job/governor';
import { append, createLog } from '../../../../agent/core/log';
import { deriveMessages } from '../../../../agent/core/loop/request/project-messages';
import type { ProviderMessage } from '../../../../agent/core/adapter';

type Log = ReturnType<typeof createLog>;

function turn(log: Log, n: number, input: number, cacheRead: number, output: number): number {
  const callId = `c${n}`;
  const { seq } = append(log, {
    kind: 'assistant', stop: 'tool-calls', usage: { input, cacheRead, output },
    parts: [{ kind: 'tool', callId, name: 'inspect_region', input: {}, argsDone: true }],
  });
  append(log, { kind: 'toolResult', callId, name: 'inspect_region', content: `read ${n}`, isError: false });
  return seq;
}

const results = (messages: ProviderMessage[]): string[] => messages.flatMap((m) => (m.role === 'tool' ? m.results.map((r) => r.content) : []));
const replay = (log: Log): ProviderMessage[] => deriveMessages(log, { budgetTokens: 1_000_000, maxTurns: 40 });

describe('the meter line', () => {
  it('tells the model after each turn where the job stands: turn, context and tokens so far', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: 'map' });
    turn(log, 1, 30000, 2000, 500);
    turn(log, 2, 32000, 30000, 700);
    const [first, second] = results(replay(log));
    expect(first).toContain('turn 1 of 40');
    expect(first).toContain('context 30,000 tokens');
    expect(second).toContain('turn 2 of 40');
    expect(second).toContain('in 62,000 (cached 32,000) out 1,200');
  });

  it('never changes a line once written, so every earlier request stays a cached prefix', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: 'map' });
    turn(log, 1, 30000, 2000, 500);
    const before = JSON.stringify(replay(log));
    turn(log, 2, 32000, 30000, 700);
    expect(JSON.stringify(replay(log)).startsWith(before.slice(0, -1))).toBe(true);
  });

  it('counts the turns a compaction took out of the replay, as the turn allowance does', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: 'map' });
    turn(log, 1, 30000, 2000, 500);
    turn(log, 2, 32000, 30000, 700);
    const retainedFromSeq = turn(log, 3, 34000, 32000, 300);
    append(log, { kind: 'compaction', summary: 'two turns of reading', retainedFromSeq });
    const [third] = results(replay(log));
    expect(third).toContain('turn 3 of 40');
    expect(third).toContain('in 96,000 (cached 64,000) out 1,500');
    expect(turnCount(log, 40).used).toBe(3);
  });

  it('is left off earlier orders and off a replay that asks for no meter', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'first', mapContext: 'map' });
    turn(log, 1, 30000, 2000, 500);
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'done' });
    append(log, { kind: 'order', text: 'second', mapContext: 'map' });
    turn(log, 2, 40000, 30000, 700);
    const [earlier, latest] = results(replay(log));
    expect(earlier).not.toContain('turn 1 of');
    expect(latest).toContain('turn 1 of 40');
    expect(results(deriveMessages(log, { budgetTokens: 1_000_000 })).join()).not.toContain(' of 40');
  });
});
