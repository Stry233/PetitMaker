import { describe, expect, it } from 'vitest';
import { append, createLog } from '../../../../agent/core/log';
import { deriveMessages } from '../../../../agent/core/loop/request/project-messages';
import type { ProviderMessage } from '../../../../agent/core/adapter';

type Log = ReturnType<typeof createLog>;

function look(log: Log, n: number): void {
  const callId = `look-${n}`;
  append(log, {
    kind: 'assistant', stop: 'tool-calls',
    parts: [{ kind: 'tool', callId, name: 'view_map', input: {}, argsDone: true }],
  });
  append(log, { kind: 'toolResult', callId, name: 'view_map', content: `view ${n}`, isError: false, image: `data:image/png;base64,P${n}` });
}

const pictures = (messages: ProviderMessage[]): string[] => messages.flatMap((m) => (
  m.role === 'tool' ? m.results.flatMap((r) => (r.image === undefined ? [] : [r.content])) : []));

const replay = (log: Log): ProviderMessage[] => deriveMessages(log, { budgetTokens: 1_000_000 });

describe('pictures in the replay', () => {
  it('keeps every earlier request byte-identical as a job takes new pictures, so the provider cache holds', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a lookout', mapContext: 'map' });
    look(log, 1);
    const before = JSON.stringify(replay(log));
    look(log, 2);
    look(log, 3);
    const after = JSON.stringify(replay(log));
    expect(after.startsWith(before.slice(0, -1))).toBe(true);
    expect(pictures(replay(log))).toEqual(['view 1', 'view 2', 'view 3']);
  });

  it('drops the pictures of earlier orders, which no longer show the map', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'first', mapContext: 'map' });
    look(log, 1);
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'done' });
    append(log, { kind: 'order', text: 'second', mapContext: 'map' });
    look(log, 2);
    expect(pictures(replay(log))).toEqual(['view 2']);
  });

  it('drops a long job\'s oldest pictures in batches, so the prefix changes at most once every four pictures', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build an island', mapContext: 'map' });
    const kept: number[] = [];
    for (let n = 1; n <= 20; n++) {
      look(log, n);
      kept.push(pictures(replay(log)).length);
    }
    expect(Math.max(...kept)).toBeLessThanOrEqual(11);
    const firstKept = (count: number, n: number): number => n - count + 1;
    const starts = kept.map((count, i) => firstKept(count, i + 1));
    const changes = starts.filter((s, i) => i > 0 && s !== starts[i - 1]).length;
    expect(changes).toBeLessThanOrEqual(Math.ceil(20 / 4));
    expect(pictures(replay(log)).at(-1)).toBe('view 20');
  });

  it('says of a look whose picture a request no longer carries that it is not attached', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'first', mapContext: 'map' });
    const said = (n: number, content: string): void => {
      const callId = `said-${n}`;
      append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId, name: 'view_map', input: {}, argsDone: true }] });
      append(log, { kind: 'toolResult', callId, name: 'view_map', content, isError: false, image: `data:image/png;base64,S${n}` });
    };
    const map = 'Rendered view of the current map attached. Ground here: 40 cells at level 1.';
    const region = 'Rendered view of region (3,4)-(20,18) attached. Ground here: 12 cells at level 2.';
    const script = 'view R(3,4,20,18): picture attached to this result. Rendered view of region (3,4)-(20,18) attached.';
    const ground = 'Ground view: 40 cells at level 1. Each piece of ground is 8 pixels square.';
    said(1, map);
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'done' });
    append(log, { kind: 'order', text: 'second', mapContext: 'map' });
    said(2, map);
    said(3, region);
    said(4, script);
    said(5, ground);
    for (let n = 6; n <= 13; n++) look(log, n);
    const results = replay(log).flatMap((m) => (m.role === 'tool' ? m.results : []));
    const dropped = results.filter((r) => r.image === undefined);
    expect(dropped).toHaveLength(5);
    for (const r of dropped) {
      expect(r.content).not.toMatch(/ attached\.|attached to this result/);
      expect(r.content).toMatch(/no longer sent/);
    }
    expect(results.filter((r) => r.image !== undefined).map((r) => r.content)).toEqual([6, 7, 8, 9, 10, 11, 12, 13].map((n) => `view ${n}`));
  });
});
