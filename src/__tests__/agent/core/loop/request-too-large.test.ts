/** A request the provider refuses for its size is sent again without its older pictures; any other refused request says what the provider answered. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../../_support/tool-facts';
import { createScriptedAdapter, type ScriptedTurn } from '../../../_support/agent/scripted-adapter';
import type { AdapterRequest } from '../../../../agent/core/adapter';
import { classify, isSizeFault } from '../../../../agent/core/errors';
import { append, createLog, eventsOf, type SessionLog } from '../../../../agent/core/log';
import { runJob } from '../../../../agent/core/loop/loop';
import { deriveView } from '../../../../agent/core/view/project-view';

const PICTURE = 'data:image/png;base64,AAAA';
const tooLarge: ScriptedTurn = { error: classify({ status: 413, message: '413 Request Entity Too Large' }) };
const close: ScriptedTurn = { events: [{ t: 'text', delta: 'Anything else?' }, { t: 'done', stop: 'stop' }] };

/** A job that has looked at the map `looks` times, each look a picture in its record. */
function looked(looks: number): SessionLog {
  const log = createLog(() => 1);
  append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
  for (let i = 0; i < looks; i++) {
    const turn = append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId: `v${i}`, name: 'view_map', input: {}, argsDone: true }], stop: 'tool-calls' });
    append(log, { kind: 'toolResult', callId: `v${i}`, name: 'view_map', content: `look ${i}`, isError: false, image: `${PICTURE}${i}`, write: false, turnSeq: turn.seq });
  }
  return log;
}

const pictures = (req: AdapterRequest): string[] =>
  req.messages.flatMap((m) => (m.role === 'tool' ? m.results.flatMap((r) => (r.image !== undefined ? [r.image] : [])) : []));

async function run(log: SessionLog, turns: ScriptedTurn[]) {
  const adapter = createScriptedAdapter(turns);
  const outcome = await runJob(log, {
    adapter, model: 'scripted-model', system: 'system prompt', tools: [],
    executor: { async execute() { return { content: 'ok', isError: false }; }, facts: stubFacts(), describe: (c) => c.name },
    oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
  });
  return { outcome, sent: adapter.requests.map(pictures) };
}

describe('a request the provider refuses for its size', () => {
  it('is told from a refused parameter by its status or its words', () => {
    for (const failure of [
      { status: 413, message: 'Request Entity Too Large' },
      { status: 400, message: 'request body too large' },
      { status: 400, message: 'Request exceeds the maximum size' },
      { message: 'Payload Too Large' },
    ]) expect(isSizeFault(classify(failure)), failure.message).toBe(true);
    expect(isSizeFault(classify({ status: 400, message: 'max_tokens is too large: 32000. This model supports at most 8192 completion tokens' }))).toBe(false);
  });

  it('[ASST-90] is sent once more by itself with only its newest picture, and the job goes on', async () => {
    const log = looked(3);
    const { outcome, sent } = await run(log, [tooLarge, close]);

    expect(outcome).toBe('done');
    expect(sent).toEqual([[`${PICTURE}0`, `${PICTURE}1`, `${PICTURE}2`], [`${PICTURE}2`]]);
    expect(eventsOf(log).some((e) => e.kind === 'incident' || e.kind === 'retry')).toBe(false);
  });

  it('[ASST-90] stops the job when the smaller request is refused too, and a continuation sends no picture', async () => {
    const log = looked(3);
    const first = await run(log, [tooLarge, tooLarge]);
    expect(first.outcome).toBe('incident');
    expect(first.sent).toHaveLength(2);

    append(log, { kind: 'resumed' });
    const second = await run(log, [close]);
    expect(second).toEqual({ outcome: 'done', sent: [[]] });
  });
});

describe('a request the provider refuses for another reason', () => {
  it('[ASST-91] keeps what the provider answered for the error, without keys or addresses', async () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
    const refused = classify({ status: 400, message: 'Requests which include `tool_use` blocks must define tools. Key sk-abcdef0123456789abcdef at https://gateway.example/v1/chat (10.1.2.3)' });
    expect(refused.cls).toBe('unknown');
    await run(log, [{ error: refused }]);

    const said = deriveView(log).jobs[0]!.errorSaid ?? '';
    expect(said).toContain('must define tools');
    expect(said).not.toMatch(/sk-abcdef|gateway\.example|10\.1\.2\.3/);
  });

  it('[ASST-91] keeps none for a fault that is not a provider\'s answer', async () => {
    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a garden', mapContext: '' });
    await run(log, [{ error: { cls: 'unknown', detail: 'Cannot read properties of undefined' } }]);
    expect(deriveView(log).jobs[0]).toMatchObject({ errorCls: 'unknown' });
    expect(deriveView(log).jobs[0]!.errorSaid).toBeUndefined();
  });
});
