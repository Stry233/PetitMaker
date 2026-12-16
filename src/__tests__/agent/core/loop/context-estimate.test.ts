import { describe, expect, it } from 'vitest';
import { append, createLog } from '../../../../agent/core/log';
import { noteSentRequest, projectRequest } from '../../../../agent/core/loop/request/project-messages';
import { estimateTokens } from '../../../../agent/core/types';

const BUDGET = { budgetTokens: 1_000_000 };

function turn(log: ReturnType<typeof createLog>, n: number, context?: number): void {
  const callId = `read-${n}`;
  append(log, {
    kind: 'assistant', stop: 'tool-calls',
    parts: [{ kind: 'tool', callId, name: 'inspect_region', input: {}, argsDone: true }],
    ...(context === undefined ? {} : { usage: { input: context, output: 10, context } }),
  });
  append(log, { kind: 'toolResult', callId, name: 'inspect_region', content: `read ${n}`, isError: false });
}

describe('the context size the assistant decides on', () => {
  it('counts Chinese text at about a token a character rather than four characters a token', () => {
    const chinese = '在选区里做一组跌水'.repeat(100);
    expect(estimateTokens(chinese)).toBeGreaterThanOrEqual(chinese.length);
    expect(estimateTokens('a'.repeat(400))).toBe(100);
  });

  it('takes the provider\'s own count of the latest request, which holds what the text estimate misses', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a park', mapContext: 'map' });
    noteSentRequest(log, projectRequest(log, BUDGET).messages);
    turn(log, 1, 50_000);
    const { total } = projectRequest(log, BUDGET);
    expect(total).toBeGreaterThanOrEqual(50_000);
    expect(total).toBeLessThan(50_100);
  });

  it('falls back to the estimate when the latest request is no longer the replay\'s prefix', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a park', mapContext: 'map' });
    noteSentRequest(log, [{ role: 'user', text: 'another request' }]);
    turn(log, 1, 50_000);
    expect(projectRequest(log, BUDGET).total).toBeLessThan(1_000);
  });

  it('falls back to the estimate for a turn whose provider gave no count', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a park', mapContext: 'map' });
    noteSentRequest(log, projectRequest(log, BUDGET).messages);
    turn(log, 1);
    expect(projectRequest(log, BUDGET).total).toBeLessThan(1_000);
  });
});
