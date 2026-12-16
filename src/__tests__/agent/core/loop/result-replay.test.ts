import { describe, expect, it } from 'vitest';
import { append, createLog } from '../../../../agent/core/log';
import { deriveMessages } from '../../../../agent/core/loop/request/project-messages';
import type { ProviderMessage } from '../../../../agent/core/adapter';

type Log = ReturnType<typeof createLog>;

const LONG = 'x'.repeat(2000);

function read(log: Log, n: number, opts: { isError?: boolean; skill?: boolean } = {}): void {
  const callId = `read-${n}`;
  append(log, {
    kind: 'assistant', stop: 'tool-calls',
    parts: [{ kind: 'tool', callId, name: opts.skill ? 'load_skill' : 'inspect_region', input: {}, argsDone: true }],
  });
  append(log, {
    kind: 'toolResult', callId, name: opts.skill ? 'load_skill' : 'inspect_region', content: `read ${n} ${LONG}`, isError: opts.isError === true,
    ...(opts.skill ? { detail: { skill: 'terrain-shaping' } } : {}),
  } as Parameters<typeof append>[1]);
}

const results = (messages: ProviderMessage[]): string[] => messages.flatMap((m) => (m.role === 'tool' ? m.results.map((r) => r.content) : []));
const whole = (messages: ProviderMessage[]): number => results(messages).filter((c) => c.endsWith(LONG)).length;
const replay = (log: Log): ProviderMessage[] => deriveMessages(log, { budgetTokens: 1_000_000 });

describe('tool results in the replay', () => {
  it('keeps a job\'s latest results whole and shortens older ones to their head, a batch at a time', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a park', mapContext: 'map' });
    const counts: number[] = [];
    for (let n = 1; n <= 40; n++) {
      read(log, n);
      counts.push(whole(replay(log)));
    }
    expect(Math.max(...counts)).toBeLessThan(25);
    expect(results(replay(log)).at(-1)).toMatch(/^read 40 /);
    expect(results(replay(log))[0]).toMatch(/^read 1 x+\n\[Older result shortened/);
    // The replayed prefix changes once per batch, not on every call.
    const changes = counts.filter((c, i) => i > 0 && c < counts[i - 1]!).length;
    expect(changes).toBeLessThanOrEqual(Math.ceil(40 / 8));
  });

  it('keeps failures and loaded skills whole however old', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a park', mapContext: 'map' });
    read(log, 1, { isError: true });
    read(log, 2, { skill: true });
    for (let n = 3; n <= 40; n++) read(log, n);
    const [failure, skill] = results(replay(log));
    expect(failure!.endsWith(LONG)).toBe(true);
    expect(skill!.endsWith(LONG)).toBe(true);
  });
});
