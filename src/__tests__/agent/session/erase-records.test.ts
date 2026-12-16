import { describe, expect, it } from 'vitest';
import { append, createLog, eventsOf } from '../../../agent/core/log';
import { helperTrail } from '../../../agent/core/view/helper-view';
import { deriveMessages } from '../../../agent/core/loop/request/project-messages';
import { eraseRecords } from '../../../agent/session/erase-records';
import { deserializeLog, serializeLog } from '../../../agent/session/log-codec';

const messages = (log: ReturnType<typeof createLog>) => JSON.stringify(deriveMessages(log, { budgetTokens: 100000 }));

describe('transcript erasure', () => {
  it('removes one complete record, its skill replay and later summaries, while retaining other records and checkpoint identities', () => {
    const log = createLog(() => 1);
    const gone = append(log, { kind: 'order', text: 'ERASE_ORDER', mapContext: 'ERASE_MAP' });
    append(log, { kind: 'assistant', parts: [{ kind: 'text', text: 'ERASE_REPLY', done: true }], stop: 'stop', raw: ['ERASE_RAW'] });
    append(log, { kind: 'toolResult', callId: 'skill', name: 'load_skill', content: 'ERASE_SKILL', isError: false,
      detail: { skill: { name: 'old', kind: 'method', title: 'ERASE_TITLE' } } });
    append(log, { kind: 'steer', text: 'ERASE_STEER' });
    append(log, { kind: 'jobEnd', outcome: 'done', summary: 'ERASE_SUMMARY' });
    const kept = append(log, { kind: 'order', text: 'keep this request', mapContext: 'retained map' });
    const checkpoint = append(log, { kind: 'checkpoint', label: 'job', undoIndex: 17 });
    append(log, { kind: 'assistant', parts: [{ kind: 'text', text: 'kept reply', done: true }], stop: 'stop', raw: ['ERASE_CARRIED_REASONING'], rawModel: 'm' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'compaction', summary: 'ERASE_COMPACTED_ORDER', retainedFromSeq: kept.seq });

    const erased = eraseRecords(log, new Set([gone.seq]));
    expect(erased).not.toBe(log);
    expect(JSON.stringify(eventsOf(erased))).not.toContain('ERASE_');
    expect(messages(erased)).not.toContain('ERASE_');
    expect(messages(erased)).toContain('keep this request');
    expect(messages(erased)).toContain('kept reply');
    expect(eventsOf(erased)).toContain(checkpoint);
    expect(erased.nextSeq).toBe(log.nextSeq);
  });

  it('[ASST-69] removes a helper\'s steps and reasoning with the record of the job that briefed it', () => {
    const log = createLog(() => 1);
    const child = createLog(() => 1);
    append(child, { kind: 'order', text: '', mapContext: '' });
    append(child, {
      kind: 'assistant', stop: 'tool-calls',
      parts: [{ kind: 'reasoning', text: 'ERASE_HELPER_THOUGHT', done: true }, { kind: 'tool', callId: 'c1', name: 'draw_area', input: { reads_as: 'ERASE_HELPER_STEP' }, argsDone: true }],
    });
    append(child, { kind: 'toolResult', callId: 'c1', name: 'draw_area', content: 'ERASE_HELPER_RESULT', isError: false, write: true });
    append(child, { kind: 'jobEnd', outcome: 'done' });
    const gone = append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId: 'd1', name: 'delegate_task', input: {}, argsDone: true }], stop: 'tool-calls' });
    append(log, {
      kind: 'toolResult', callId: 'd1', name: 'delegate_task', content: 'helper done', isError: false, write: true,
      detail: { helper: { label: 'hill', task: 'raise a hill', turns: 20, area: { origin: { x: 0, y: 0 }, width: 10, height: 10 }, events: helperTrail(eventsOf(child)) } },
    });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'order', text: 'keep this request', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });

    expect(serializeLog(log)).toContain('ERASE_HELPER_THOUGHT');
    const erased = eraseRecords(log, new Set([gone.seq]));
    expect(serializeLog(erased)).not.toContain('ERASE_HELPER');
    expect(deserializeLog(serializeLog(erased))).not.toBeNull();
  });

  it('reads back a rewound job that briefed a helper, and removes its trail and its rewind with its record', () => {
    const log = createLog(() => 1);
    const child = createLog(() => 1);
    append(child, { kind: 'order', text: '', mapContext: '' });
    append(child, { kind: 'assistant', stop: 'stop', parts: [{ kind: 'reasoning', text: 'ERASE_HELPER_THOUGHT', done: true }] });
    append(child, { kind: 'jobEnd', outcome: 'done' });
    const gone = append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    append(log, { kind: 'checkpoint', label: 'job', undoIndex: 3 });
    append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId: 'd1', name: 'delegate_task', input: {}, argsDone: true }], stop: 'tool-calls' });
    append(log, {
      kind: 'toolResult', callId: 'd1', name: 'delegate_task', content: 'helper done', isError: false, write: true,
      detail: { helper: { label: 'hill', task: 'raise a hill', turns: 20, area: { origin: { x: 0, y: 0 }, width: 10, height: 10 }, events: helperTrail(eventsOf(child)) } },
    });
    append(log, { kind: 'jobEnd', outcome: 'done', undoIndex: 5 });
    const kept = append(log, { kind: 'order', text: 'keep this request', mapContext: '' });
    append(log, { kind: 'checkpoint', label: 'job', undoIndex: 5 });
    append(log, { kind: 'jobEnd', outcome: 'done', undoIndex: 6 });
    append(log, { kind: 'rewound', orderSeq: gone.seq, undoIndex: 3 });
    append(log, { kind: 'rewound', orderSeq: kept.seq, undoIndex: 3 });

    const stored = deserializeLog(serializeLog(log))!;
    expect(eventsOf(stored).filter((e) => e.kind === 'rewound')).toHaveLength(2);
    expect(serializeLog(stored)).toContain('ERASE_HELPER_THOUGHT');

    const erased = eraseRecords(stored, new Set([gone.seq]));
    expect(serializeLog(erased)).not.toContain('ERASE_HELPER');
    expect(eventsOf(erased).filter((e) => e.kind === 'rewound')).toMatchObject([{ orderSeq: kept.seq }]);
    expect(deserializeLog(serializeLog(erased))).not.toBeNull();
  });

  it('removes deleted fragments and summaries after quota pruning removed their order event', () => {
    const log = createLog();
    const order = append(log, { kind: 'order', text: 'SECRET', mapContext: '' });
    append(log, { kind: 'assistant', parts: [{ kind: 'text', text: 'SECRET fragment', done: true }], stop: 'stop' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    const kept = append(log, { kind: 'order', text: 'keep', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'compaction', summary: 'SECRET summary', retainedFromSeq: kept.seq });
    const pruned = { ...log, events: log.events.slice(1) };
    const erased = eraseRecords(pruned, new Set([order.seq]));
    expect(JSON.stringify(eventsOf(erased))).not.toContain('SECRET');
    expect(messages(erased)).toContain('keep');
  });

  it('retains summaries made before the deleted record existed', () => {
    const log = createLog();
    const summary = append(log, { kind: 'compaction', summary: 'earlier context', retainedFromSeq: 1 });
    const gone = append(log, { kind: 'order', text: 'erase', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    expect(eventsOf(eraseRecords(log, new Set([gone.seq])))).toEqual([summary]);
  });

  it('never reuses a deleted order ID after an empty-log storage round trip', () => {
    const log = createLog();
    const gone = append(log, { kind: 'order', text: 'erase', mapContext: '' });
    append(log, { kind: 'jobEnd', outcome: 'done' });
    const erased = eraseRecords(log, new Set([gone.seq]));
    const restored = deserializeLog(serializeLog(erased))!;
    expect(eventsOf(restored)).toEqual([]);
    expect(append(restored, { kind: 'order', text: 'new', mapContext: '' }).seq).toBe(log.nextSeq);
  });

  it.each([0, -1, 1.5, '3'])('rejects an invalid persisted sequence watermark %s', (nextSeq) => {
    expect(deserializeLog(JSON.stringify({ v: 3, events: [], nextSeq }))).toBeNull();
  });
});
