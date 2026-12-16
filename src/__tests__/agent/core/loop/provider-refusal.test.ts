/** A provider that declines to answer ends the job in words, not in silence. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter } from '../../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf } from '../../../../agent/core/log';
import { runJob } from '../../../../agent/core/loop/loop';
import { deriveMessages } from '../../../../agent/core/loop/request/project-messages';
import { deriveView } from '../../../../agent/core/view/project-view';

describe('a turn the provider declined to answer', () => {
  it('[ASST-87] ends the job at once, and its record says the provider declined', async () => {
    const adapter = createScriptedAdapter([{ events: [{ t: 'done', stop: 'refused' }] }]);
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
    const outcome = await runJob(log, {
      adapter, model: 'scripted-model', system: 'system prompt', tools: [{ name: 'paint_terrain', description: '', parameters: {} }],
      executor: { async execute() { return { content: 'ok', isError: false }; }, facts: stubFacts(['paint_terrain']), describe: (c) => c.name },
      oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
    });

    expect(outcome).toBe('aborted');
    expect(adapter.requests, 'no reminder asks a provider that declined to try again').toHaveLength(1);
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'refused' });
    expect(deriveView(log)).toMatchObject({ phase: 'ended', jobs: [{ stoppedBy: 'refused' }] });

    append(log, { kind: 'order', text: 'build a pond', mapContext: '' });
    expect(deriveMessages(log, { budgetTokens: 100_000 }).filter((m) => m.role === 'assistant'), 'the declined turn is not sent again').toEqual([]);
  });
});
