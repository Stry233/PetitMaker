import { describe, expect, it } from 'vitest';
import { append, createLog } from '../../../../agent/core/log';
import { deriveMessages } from '../../../../agent/core/loop/request/project-messages';

const reasoning = (text: string) => ({ dialect: 'chat', fields: { reasoning_content: text }, calls: [] });

describe('reasoning in the replay', () => {
  it('sends a job\'s own reasoning back with its calls, as thinking providers require within a tool chain', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build', mapContext: 'map' });
    append(log, {
      kind: 'assistant', stop: 'tool-calls', raw: reasoning('THIS_JOB'), rawModel: 'm',
      parts: [{ kind: 'tool', callId: 'c1', name: 'inspect_region', input: {}, argsDone: true }],
    });
    append(log, { kind: 'toolResult', callId: 'c1', name: 'inspect_region', content: 'read', isError: false });
    expect(JSON.stringify(deriveMessages(log, { budgetTokens: 1_000_000 }))).toContain('THIS_JOB');
  });

  it('leaves out an earlier order\'s reasoning, which providers drop once a new request starts', () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'first', mapContext: 'map' });
    append(log, {
      kind: 'assistant', stop: 'tool-calls', raw: reasoning('EARLIER_JOB'), rawModel: 'm',
      parts: [{ kind: 'tool', callId: 'c1', name: 'inspect_region', input: {}, argsDone: true }],
    });
    append(log, { kind: 'toolResult', callId: 'c1', name: 'inspect_region', content: 'read', isError: false });
    append(log, { kind: 'assistant', stop: 'stop', raw: reasoning('EARLIER_CLOSE'), rawModel: 'm', parts: [{ kind: 'text', text: 'done', done: true }] });
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'done' });
    append(log, { kind: 'order', text: 'second', mapContext: 'map' });
    const replay = JSON.stringify(deriveMessages(log, { budgetTokens: 1_000_000 }));
    expect(replay).not.toContain('EARLIER_JOB');
    expect(replay).not.toContain('EARLIER_CLOSE');
    expect(replay).toContain('inspect_region');
  });
});
