import { describe, expect, it } from 'vitest';
import { append, createLog, eventsOf } from '../../../../../agent/core/log';
import { answerGate, askGate, awaitGate, pendingGate, shouldGate, shouldGatePlan } from '../../../../../agent/core/loop/input/gates';
import type { GateLevel } from '../../../../../agent/core/tool-facts';
import type { Oversight } from '../../../../../agent/core/types';
import { derivePhase, deriveView } from '../../../../../agent/core/view/project-view';
import { restApproved } from '../../../../../agent/core/loop/job/job-reads';

describe('shouldGate', () => {
  const base = { level: 'wide' as GateLevel, oversight: 'strict' as Oversight, restApproved: false };

  it('an approved rest never gates, whatever else is true', () => {
    expect(shouldGate({ ...base, restApproved: true })).toBe(false);
  });

  it('a non-write never gates, whatever else is true', () => {
    expect(shouldGate({ ...base, level: 'none', oversight: 'strict' })).toBe(false);
  });

  it('[ASST-15] yolo never gates', () => {
    expect(shouldGate({ ...base, oversight: 'yolo' })).toBe(false);
  });

  it('[ASST-15] strict gates every write, wide or narrow', () => {
    expect(shouldGate({ ...base, oversight: 'strict', level: 'wide' })).toBe(true);
    expect(shouldGate({ ...base, oversight: 'strict', level: 'write' })).toBe(true);
  });

  it('[ASST-15] checkpoint gates every wide write and no narrow one', () => {
    expect(shouldGate({ ...base, oversight: 'checkpoint', level: 'wide' })).toBe(true);
    expect(shouldGate({ ...base, oversight: 'checkpoint', level: 'write' })).toBe(false);
  });

  it('[ASST-33] a call that always asks is gated under every oversight, and after the rest was approved', () => {
    for (const oversight of ['strict', 'checkpoint', 'yolo'] as const) {
      for (const restApproved of [false, true]) expect(shouldGate({ level: 'always', oversight, restApproved })).toBe(true);
    }
  });
});

describe('shouldGatePlan', () => {
  it('gates a plan under strict and checkpoint oversight until the session allows all', () => {
    expect(shouldGatePlan({ oversight: 'strict', restApproved: false })).toBe(true);
    expect(shouldGatePlan({ oversight: 'checkpoint', restApproved: false })).toBe(true);
    expect(shouldGatePlan({ oversight: 'yolo', restApproved: false })).toBe(false);
    expect(shouldGatePlan({ oversight: 'checkpoint', restApproved: true })).toBe(false);
  });
});

describe('askGate / pendingGate / answerGate', () => {
  it('does not carry an unanswered gate into a later job', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'old job', mapContext: '' });
    askGate(log, { scope: 'tool', callId: 'old', summary: 'paint' });
    append(log, { kind: 'jobEnd', outcome: 'aborted' });
    expect(pendingGate(log)).toBeUndefined();
    append(log, { kind: 'order', text: 'new job', mapContext: '' });
    expect(pendingGate(log)).toBeUndefined();
    const next = askGate(log, { scope: 'tool', callId: 'new', summary: 'paint' });
    expect(pendingGate(log)?.gateId).toBe(next);
  });

  it('askGate appends gateAsked with a fresh gateId; pendingGate returns it until answerGate appends the pair', () => {
    const log = createLog();
    const gateId = askGate(log, { scope: 'tool', callId: 'call-1', summary: 'paint a mountain' });
    expect(typeof gateId).toBe('string');
    expect(gateId.length).toBeGreaterThan(0);

    const pending = pendingGate(log);
    expect(pending).toEqual({ gateId, scope: 'tool', callId: 'call-1', summary: 'paint a mountain' });

    answerGate(log, gateId, 'allow');
    expect(pendingGate(log)).toBeUndefined();
  });

  it('[ASST-73] keeps every open question answerable, oldest first, whichever is answered', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    const first = askGate(log, { scope: 'tool', summary: 'raise the west terrace' });
    const second = askGate(log, { scope: 'tool', summary: 'raise the east terrace' });
    expect(deriveView(log).gates?.map((gate) => gate.gateId)).toEqual([first, second]);
    expect(pendingGate(log)?.gateId).toBe(first);

    answerGate(log, second, 'allow');
    const view = deriveView(log);
    expect(view.phase).toBe('gated');
    expect(view.gates?.map((gate) => gate.gateId)).toEqual([first]);

    answerGate(log, first, 'skip');
    expect(deriveView(log).gates).toBeUndefined();
    expect(deriveView(log).phase).toBe('thinking');
  });

  it('[ASST-76] an approval of the rest lasts as long as its job, a held and continued one included', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    answerGate(log, askGate(log, { scope: 'tool', summary: 'raise a terrace' }), 'allow-rest');
    append(log, { kind: 'paused' });
    append(log, { kind: 'resumed' });
    expect(restApproved(log)).toBe(true);

    append(log, { kind: 'jobEnd', outcome: 'done' });
    append(log, { kind: 'order', text: 'build more', mapContext: '' });
    expect(restApproved(log)).toBe(false);
  });

  it('[ASST-76] approving the rest answers the questions already open with it', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    const first = askGate(log, { scope: 'tool', summary: 'raise the west terrace', offersRest: true });
    const second = askGate(log, { scope: 'tool', summary: 'raise the east terrace', offersRest: true });
    answerGate(log, first, 'allow-rest');
    expect(pendingGate(log)).toBeUndefined();
    expect(deriveView(log).current?.asks.map((ask) => ask.verdict)).toEqual(['approved-rest', 'approved-rest']);
    expect(() => answerGate(log, second, 'skip')).toThrow();
  });

  it('[ASST-34] approving the rest leaves open a question that did not offer it, which keeps its own answer', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    const edit = askGate(log, { scope: 'tool', summary: 'raise the west terrace', offersRest: true });
    const own = askGate(log, { scope: 'tool', summary: 'move the map to another planet' });
    answerGate(log, edit, 'allow-rest');
    expect(pendingGate(log)?.gateId).toBe(own);
    answerGate(log, own, 'skip');
    expect(deriveView(log).current?.asks.map((ask) => ask.verdict)).toEqual(['approved-rest', 'declined']);
  });

  it('[ASST-73] with several questions open, a decline or words release their own call alone', () => {
    const log = createLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    append(log, {
      kind: 'assistant', stop: 'tool-calls',
      parts: ['a', 'b', 'c'].map((callId) => ({ kind: 'tool' as const, callId, name: 'draw_area', input: {}, argsDone: true })),
    });
    const [a, b, c] = ['a', 'b', 'c'].map((callId) => askGate(log, { scope: 'tool', callId, summary: `raise ${callId}` }));

    answerGate(log, b!, 'skip');
    answerGate(log, c!, 'words', 'not there');
    expect(derivePhase(log)).toBe('gated');
    expect(pendingGate(log)?.gateId).toBe(a);

    // The approved call is the one still running; the other two never run.
    answerGate(log, a!, 'allow');
    expect(derivePhase(log)).toBe('executing');
    append(log, { kind: 'toolResult', callId: 'a', name: 'draw_area', content: 'ok', isError: false });
    expect(derivePhase(log)).toBe('thinking');
  });

  it('answerGate throws for an unknown gateId', () => {
    const log = createLog();
    expect(() => answerGate(log, 'gate-nope', 'allow')).toThrow();
  });

  /**
   * The settle race is the reachable one: a press landing in the frame between `jobEnd` reaching the
   * log and React removing the card. Without the throw the append would be legal, the fold would
   * attach it to nothing, and the event would sit invisible in the persisted session.
   */
  it('answerGate throws once the gate\'s job has SETTLED under it', () => {
    const log = createLog();
    const gateId = askGate(log, { scope: 'tool', summary: 'paint' });
    append(log, { kind: 'jobEnd', outcome: 'aborted' });
    expect(() => answerGate(log, gateId, 'allow')).toThrow();
    expect(eventsOf(log).some((e) => e.kind === 'gateAnswered')).toBe(false);
  });

  it('answerGate throws once an INCIDENT has ended the job under it', () => {
    const log = createLog();
    const gateId = askGate(log, { scope: 'tool', summary: 'paint' });
    append(log, { kind: 'incident', error: { cls: 'network', detail: 'gone' } });
    expect(() => answerGate(log, gateId, 'skip')).toThrow();
  });

  /** A pause is not a settle: the loop re-enters the same gate on resume, so an answer stays legal. */
  it('answerGate still accepts an answer across a pause', () => {
    const log = createLog();
    const gateId = askGate(log, { scope: 'tool', summary: 'paint' });
    append(log, { kind: 'pauseRequested' });
    append(log, { kind: 'paused' });
    expect(() => answerGate(log, gateId, 'allow')).not.toThrow();
  });

  /** A `jobEnd` from an earlier job does not settle a later gate. */
  it('answerGate does not look past a jobEnd that came BEFORE the ask', () => {
    const log = createLog();
    append(log, { kind: 'jobEnd', outcome: 'done' });
    const gateId = askGate(log, { scope: 'tool', summary: 'paint' });
    expect(() => answerGate(log, gateId, 'allow')).not.toThrow();
  });

  it('answerGate throws for an already-answered gateId', () => {
    const log = createLog();
    const gateId = askGate(log, { scope: 'tool', summary: 'do it' });
    answerGate(log, gateId, 'allow');
    expect(() => answerGate(log, gateId, 'skip')).toThrow();
  });
});

describe('awaitGate', () => {

  it('resolves immediately when the answer is ALREADY in the log (reload-resume)', async () => {
    const log = createLog();
    const gateId = askGate(log, { scope: 'tool', summary: 'paint' });
    answerGate(log, gateId, 'allow-rest');
    const controller = new AbortController();
    const result = await awaitGate(log, gateId, controller.signal);
    expect(result).toEqual({ answer: 'allow-rest', words: undefined });
  });
});
