import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';

// Hoisted above every import so the region and endpoint tests can read the base URL the OpenAI SDK
// constructor receives when the adapter loads it on its first request.
const { openAiCtorMock } = vi.hoisted(() => ({ openAiCtorMock: vi.fn() }));
vi.mock('openai', () => {
  class MockOpenAI {
    chat = { completions: { create: vi.fn() } };
    models = { list: vi.fn() };
    constructor(opts: unknown) { openAiCtorMock(opts); }
  }
  return { default: MockOpenAI };
});
// The Anthropic SDK records the conversation its adapter sends, so a replay test reads the wire itself.
const { anthropicSent } = vi.hoisted(() => ({ anthropicSent: [] as unknown[] }));
vi.mock('@anthropic-ai/sdk', () => {
  class MockAnthropic {
    messages = {
      stream: (params: { messages: unknown }) => {
        anthropicSent.push(params.messages);
        return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => ({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } }) };
      },
    };
  }
  return { default: MockAnthropic };
});

import { createDefaultRegistry } from '../../../rules';
import { makeState, makeExecutor, makeTemplate } from '../../_support/map-state';
import { useEditorStore } from '../../../state/store';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { takeBackJob } from '../../../agent/panel/verbs';

import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf } from '../../../agent/core/log';
import { answerGate, pendingGate } from '../../../agent/core/loop/input/gates';
import { MAX_TURNS_DEFAULT } from '../../../agent/core/loop/job/governor';
import { emptyTurnNudge, reasoningOnlyNudge } from '../../../agent/core/loop/request/nudges';
import { deriveView } from '../../../agent/core/view/project-view';
import { deriveMessages } from '../../../agent/core/loop/request/project-messages';
import { deserializeLog, serializeLog } from '../../../agent/session/log-codec';
import { ORDER_PICTURES_MAX, type Part, type StreamEvent } from '../../../agent/core/types';
import type { Adapter } from '../../../agent/core/adapter';
import { buildMapContext, executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { helperViews, panelView, useAgentSession } from '../../../agent/session/session-store';
import { helperOf, stallReading } from '../../../agent/panel';
import { SUBAGENT_MAX_TURNS } from '../../../agent/core/loop/job/governor';
import { __resetModelCatalog } from '../../../agent/providers/model-catalog';
import { createRunner, type RunnerConfig } from '../../../agent/exec/runner';
import { agentSessionPort, type SessionPort } from '../../../agent/exec/session-port';
import type { Scripted } from '../../_support/agent/scripted-connect';
import { translateFor } from '../../../i18n/context';
import { composerRoute } from '../../../agent/core/loop/input/composer-routing';
import { draws, reader, runs, steps } from '../../_support/property';

vi.mock('../../../agent/providers/connect', async (real) => (await import('../../_support/agent/scripted-connect')).scriptedConnect(await real()));

/** A runner config that may carry the scripted adapter its connection builds. */
type TestConfig = RunnerConfig & Scripted;

const screening = vi.hoisted(() => ({ refuse: new Set<string>(), signals: [] as AbortSignal[], texts: [] as string[], unavailable: false }));
// The runner asks the export text check before a provider sees an order; here the check is a lookup.
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async (parts: { text: string }[], signal: AbortSignal) => {
    screening.signals.push(signal);
    screening.texts.push(parts[0]!.text);
    if (screening.unavailable) throw new Error('check unavailable');
    return [...screening.refuse].some((t) => parts[0]!.text.includes(t)) ? { allowed: false, reason: 'political', fields: ['description'] } : { allowed: true };
  },
}));

const pictureCheck = vi.hoisted(() => ({ blocked: false }));
// The picture check reads decoded pictures in a worker; here the decoding is a stand-in and the verdict a switch.
vi.mock('../../../platform/async/load-image', async (importOriginal) => ({
  ...await importOriginal<object>(),
  loadImage: async (url: string) => ({ url, width: 1, height: 1 }),
}));
vi.mock('../../../editor/review/map-capture', async (importOriginal) => ({
  ...await importOriginal<object>(),
  reviewRaster: (source: { url: string }) => ({ width: 1, height: 1, pixels: source.url }),
}));
vi.mock('../../../editor/review/edition-review', async (importOriginal) => {
  const real = await importOriginal<{ liveMapCheck: object }>();
  return { ...real, liveMapCheck: { ...real.liveMapCheck, pictures: async () => ({ status: pictureCheck.blocked ? 'blocked' : 'clear' }) } };
});

/** Drains the microtask queue. Scripted turns resolve through promise chains alone, so a fixed
 *  number of `await`s runs a job up to its next blocking wait (an open gate, or its settle). */
async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

function textTurn(text: string): ScriptedTurn {
  return { events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] };
}
function toolTurn(calls: { callId: string; name: string; args?: Record<string, unknown> }[]): ScriptedTurn {
  return { events: [{ t: 'done', stop: 'tool-calls', final: calls.map((c) => ({ callId: c.callId, name: c.name, args: c.args, rawArgs: JSON.stringify(c.args ?? {}) })) }] };
}

/** A fresh state and executor on every call, so a spy can count how often the runner asks. */
function makeToolDepsFactory(size = 20): () => AgentToolDeps {
  return () => {
    const state = makeState(size, size);
    const exec = makeExecutor(state);
    return { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  };
}

function makeCfg(overrides: Partial<TestConfig> = {}, draftReplies = false): TestConfig {
  const source = overrides.scripted;
  // Build scripts reserve their turns for map work; optional drafts have a separate response.
  const scripted: Adapter | undefined = source && !draftReplies ? {
    async *stream(request, signal) {
      if (request.tools.length === 0 && request.maxOutputTokens === 256) {
        yield { t: 'text', delta: '{"reply":null}' };
        yield { t: 'done', stop: 'stop' };
      } else yield* source.stream(request, signal);
    },
    listModels: signal => source.listModels(signal),
  } : source;
  return {
    providerId: 'claude',
    apiKey: 'test-key',
    model: 'scripted-model',
    oversight: 'yolo',
    makeToolDeps: makeToolDepsFactory(),
    registry: createDefaultRegistry(),
    session: agentSessionPort,
    ...overrides,
    ...(scripted ? { scripted } : {}),
  };
}

beforeEach(() => {
  useAgentSession.getState().clearSession();
});

describe('a picture sent with an order through the runner', () => {
  const PICTURE = 'data:image/jpeg;base64,AAAA';
  const given = (adapter: ReturnType<typeof createScriptedAdapter>): string[][] =>
    adapter.requests.map((req) => req.messages.flatMap((m) => (m.role === 'user' ? m.images ?? [] : [])));

  it('[ASST-128] goes into the order and its first request, and the runner says an order took it', async () => {
    const adapter = createScriptedAdapter([textTurn('Built.')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));
    expect(runner.send('build a pond like this', [{ from: 'file', image: PICTURE }])).toBe(true);
    await flush();
    const order = eventsOf(useAgentSession.getState().log)[0] as Extract<ReturnType<typeof eventsOf>[number], { kind: 'order' }>;
    expect(order.pictures).toEqual([{ from: 'file', image: PICTURE }]);
    expect(given(adapter)[0]).toEqual([PICTURE]);
  });

  it('[ASST-128] files no more pictures with an order than one carries, the first ones given', async () => {
    const adapter = createScriptedAdapter([textTurn('Built.')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));
    const six = [1, 2, 3, 4, 5, 6].map((n) => ({ from: 'file' as const, image: `${PICTURE}${n}` }));
    expect(runner.send('build a pond like these', six)).toBe(true);
    await flush();
    expect(given(adapter)[0]).toEqual(six.slice(0, ORDER_PICTURES_MAX).map((picture) => picture.image));
  });

  it('[ASST-129] is kept out of the requests of a model that takes no pictures', async () => {
    const adapter = createScriptedAdapter([textTurn('Built.')]);
    const runner = createRunner(makeCfg({ scripted: adapter, providerId: 'deepseek', model: 'deepseek-chat' }));
    runner.send('build a pond like this', [{ from: 'file', image: PICTURE }]);
    await flush();
    expect(given(adapter)[0]).toEqual([]);
  });

  it('[ASST-128] hands the pictures back with the words when the order is refused for its words', async () => {
    screening.refuse.add('forbidden thing');
    const adapter = createScriptedAdapter([textTurn('should never stream')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));
    const pictures = [{ from: 'file' as const, image: PICTURE }, { from: 'view' as const, image: `${PICTURE}B` }];
    expect(runner.send('draw the forbidden thing', pictures)).toBe(true);
    await flush();
    screening.refuse.clear();
    expect(adapter.requests).toHaveLength(0);
    expect(useAgentSession.getState().returnedNotes).toBe('draw the forbidden thing');
    // Each returned picture reaches a field once.
    expect(useAgentSession.getState().takeReturnedPictures()).toEqual(pictures);
    expect(useAgentSession.getState().takeReturnedPictures()).toBeNull();
  });

  it('[ASST-130] hands the words back and no picture when the check refuses a picture', async () => {
    pictureCheck.blocked = true;
    const adapter = createScriptedAdapter([textTurn('should never stream')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));
    expect(runner.send('build a pond like this', [{ from: 'file', image: PICTURE }])).toBe(true);
    await flush();
    pictureCheck.blocked = false;
    expect(adapter.requests).toHaveLength(0);
    expect(useAgentSession.getState().returnedNotes).toBe('build a pond like this');
    expect(useAgentSession.getState().takeReturnedPictures()).toBeNull();
  });

  it('[ASST-128] stays the caller\'s when the words open no order: another tab has the map, or a job is in hand', async () => {
    const adapter = createScriptedAdapter([textTurn('Built.')]);
    let taken = true;
    const runner = createRunner(makeCfg({ scripted: adapter, mapTaken: () => taken }));
    expect(runner.send('build a pond like this', [{ from: 'file', image: PICTURE }])).toBe(false);
    expect(useAgentSession.getState().returnedNotes).toBe('build a pond like this');
    expect(eventsOf(useAgentSession.getState().log)).toEqual([]);
    taken = false;
    expect(runner.send('build a pond like this', [{ from: 'file', image: PICTURE }])).toBe(true);
    expect(runner.send('make it rounder', [{ from: 'view', image: PICTURE }])).toBe(false);
    await flush();
  });
});

afterEach(() => {
  vi.useRealTimers();
  __resetModelCatalog();
});

describe('exec/runner', () => {

  it('[ASST-18] files a refused order as a finished job with a local reply and no model turn', async () => {
    screening.refuse.add('draw the forbidden thing');
    const turns: ScriptedTurn[] = [textTurn('should never stream')];
    const adapter = createScriptedAdapter(turns);
    const runner = createRunner(makeCfg({ scripted: adapter, uiLocale: 'zh' }));
    runner.send('draw the forbidden thing');
    await flush();
    screening.refuse.clear();
    const events = eventsOf(useAgentSession.getState().log);
    expect(events.map((e) => e.kind)).toEqual(['order', 'assistant', 'jobEnd']);
    const refusal = translateFor('zh', 'agent.refusal.order_quoted', { quotes: translateFor('zh', 'agent.refusal.quote', { text: 'draw the forbidden thing' }) });
    const reply = events[1] as Extract<typeof events[number], { kind: 'assistant' }>;
    expect(reply.parts).toEqual([{ kind: 'text', text: refusal, done: true }]);
    expect((events[2] as Extract<typeof events[number], { kind: 'jobEnd' }>).outcome).toBe('done');
    expect(runner.active()).toBe(false);
    expect(turns.length).toBe(1);
    expect(deriveView(useAgentSession.getState().log).phase).not.toBe('running');
    expect(deriveView(useAgentSession.getState().log).jobs.at(-1), 'the job closes on the local reply, so the panel shows it')
      .toMatchObject({ outcome: 'done', kind: 'answer', summary: refusal });
  });

  describe('naming what the check refused in an order', () => {
    const quoted = (...texts: string[]): string => translateFor('en', 'agent.refusal.order_quoted', {
      quotes: texts.map((text) => translateFor('en', 'agent.refusal.quote', { text })).join('\n\n'),
    });
    const refusedOrder = async (order: string): Promise<string | undefined> => {
      const runner = createRunner(makeCfg({ scripted: createScriptedAdapter([textTurn('should never stream')]) }));
      runner.send(order);
      for (let i = 0; i < 20 && runner.active(); i++) await flush();
      return deriveView(useAgentSession.getState().log).jobs.at(-1)?.summary;
    };
    afterEach(() => screening.refuse.clear());

    it('[ASST-18] quotes each sentence the check refuses and puts the order back in the field', async () => {
      screening.refuse.add('forbidden thing');
      const order = 'Lay a pond by the plaza. Then draw the forbidden thing! Add two lamps.\nAnd one more forbidden thing';
      expect(await refusedOrder(order)).toBe(quoted('Then draw the forbidden thing!', 'And one more forbidden thing'));
      expect(useAgentSession.getState().returnedNotes).toBe(order);
    });

    it('[ASST-18] quotes Chinese sentences, which end on full-width marks with no space after', async () => {
      screening.refuse.add('禁止的东西');
      expect(await refusedOrder('在广场旁边挖一个池塘。然后画禁止的东西。最后放两盏路灯。')).toBe(quoted('然后画禁止的东西。'));
    });

    it('[ASST-18] quotes two neighbouring sentences together when the check refuses only the pair', async () => {
      screening.refuse.add('plaza. Then');
      expect(await refusedOrder('Lay a pond by the plaza. Then draw a well. Add two lamps.')).toBe(quoted('Lay a pond by the plaza. Then draw a well.'));
    });

    it('[ASST-18] says the order is back in the field when no sentence or pair alone is refused', async () => {
      screening.refuse.add('plaza. Then draw a well. Add');
      const order = 'Lay a pond by the plaza. Then draw a well. Add two lamps.';
      expect(await refusedOrder(order)).toBe(translateFor('en', 'agent.refusal.order'));
      expect(useAgentSession.getState().returnedNotes).toBe(order);
    });
  });

  it('screens an order on an engine with no AbortSignal.timeout, under a signal that can still abort', async () => {
    // Safari before 16 has no `AbortSignal.timeout`; the check is still bounded.
    const had = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
    Reflect.deleteProperty(AbortSignal, 'timeout');
    screening.signals.length = 0;
    try {
      const adapter = createScriptedAdapter([textTurn('hello')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('lay a plaza');
      await flush();
      expect(screening.signals).toHaveLength(1);
      expect(screening.signals[0]).toBeInstanceOf(AbortSignal);
      expect(screening.signals[0]!.aborted).toBe(false);
      expect(eventsOf(useAgentSession.getState().log).map((e) => e.kind)).toContain('assistant');
      expect(runner.active()).toBe(false);
    } finally {
      if (had) Object.defineProperty(AbortSignal, 'timeout', had);
    }
  });

  describe('screening the user\'s words', () => {
    const REFUSAL = translateFor('en', 'agent.refusal.order_quoted', { quotes: translateFor('en', 'agent.refusal.quote', { text: 'draw the forbidden thing' }) });
    const sent = (adapter: { requests: unknown[] }) => JSON.stringify(adapter.requests);
    afterEach(() => {
      screening.refuse.clear();
      screening.texts.length = 0;
      screening.unavailable = false;
    });

    it('[ASST-18] checks an order longer than one review window in full and refuses a phrase past the first window', async () => {
      screening.refuse.add('forbidden thing');
      const order = `${'Lay a quiet pond with flowers around it near the plaza. '.repeat(80)}then draw the forbidden thing`;
      expect(order.length).toBeGreaterThan(4096);
      const adapter = createScriptedAdapter([textTurn('should never stream')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send(order);
      // The refused order is then searched sentence by sentence, one check after another.
      for (let i = 0; i < 20 && runner.active(); i++) await flush();
      expect(screening.texts.length).toBeGreaterThan(1);
      expect(eventsOf(useAgentSession.getState().log).map((e) => e.kind)).toEqual(['order', 'assistant', 'jobEnd']);
      expect(adapter.requests).toHaveLength(0);
    });

    it('[ASST-18] never sends a refused order\'s words: not with the next order, in a continued job, after a reload or from a record the released version stored', async () => {
      screening.refuse.add('forbidden thing');
      const adapter = createScriptedAdapter([textTurn('A pond it is.'), textTurn('And a bridge.')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('draw the forbidden thing');
      await flush();
      runner.send('lay a pond');
      runner.stop();
      await flush();
      runner.resume();
      await flush();
      runner.send('and a bridge');
      await flush();
      expect(adapter.requests).toHaveLength(2);
      expect(sent(adapter)).toContain('lay a pond');
      expect(sent(adapter)).not.toContain('forbidden thing');
      expect(sent(adapter)).not.toContain(REFUSAL);

      const log = useAgentSession.getState().log;
      const replayed = (stored: string): string => JSON.stringify(deriveMessages(deserializeLog(stored)!, { budgetTokens: 1_000_000 }));
      expect(replayed(serializeLog(log))).toContain('lay a pond');
      expect(replayed(serializeLog(log))).not.toContain('forbidden thing');
      expect(deriveView(deserializeLog(serializeLog(log))!).jobs[0], 'the panel keeps the order and the reply that declines it')
        .toMatchObject({ orderText: 'draw the forbidden thing', summary: REFUSAL });
      // The released version stored a refused order's reply without a mark and its job's end without the reply.
      const released = serializeLog(log).replace(',"local":true', '').replace(`,"summary":${JSON.stringify(REFUSAL)}`, '');
      expect(released.length).toBeLessThan(serializeLog(log).length - REFUSAL.length);
      expect(replayed(released)).toContain('lay a pond');
      expect(replayed(released)).not.toContain('forbidden thing');
    });

    it('[ASST-19] drops a refused mid-job note with a refusal line and carries the job on', async () => {
      screening.refuse.add('forbidden note');
      const adapter = createScriptedAdapter([
        toolTurn([{ callId: 'c1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 1, y2: 1 } }]),
        textTurn('Done now. Anything else?'),
      ]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('go');
      runner.send('add the forbidden note');
      runner.send('and a bridge');
      await flush();
      const log = useAgentSession.getState().log;
      expect(eventsOf(log).filter((e) => e.kind === 'noteRefused')).toHaveLength(1);
      expect(adapter.requests).toHaveLength(2);
      expect(sent(adapter)).not.toContain('forbidden note');
      expect(sent(adapter)).toContain('and a bridge');
      const view = deriveView(log);
      expect(view.phase).toBe('idle');
      expect(view.queuedSteers).toEqual([]);
      const job = view.jobs[view.jobs.length - 1]!;
      expect(job.refusals).toEqual([translateFor('en', 'agent.refusal.note_quoted', { quotes: translateFor('en', 'agent.refusal.quote', { text: 'add the forbidden note' }) })]);
      expect(job.steerNotes).toEqual(['and a bridge']);
      expect(job.outcome).toBe('done');
    });

    it('[ASST-19] drops a refused resume note before the resumed job\'s first turn', async () => {
      screening.refuse.add('forbidden note');
      const adapter = createScriptedAdapter([
        toolTurn([{ callId: 'c1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 1, y2: 1 } }]),
        textTurn('Resumed and done. Anything else?'),
      ]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('go');
      runner.stop();
      await flush();
      runner.send('continue with the forbidden note');
      await flush();
      const log = useAgentSession.getState().log;
      expect(eventsOf(log).some((e) => e.kind === 'noteRefused')).toBe(true);
      expect(sent(adapter)).not.toContain('forbidden note');
      expect(eventsOf(log)[eventsOf(log).length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    });

    it('[ASST-19] counts a refused typed gate answer as a skip that never reaches the model', async () => {
      screening.refuse.add('forbidden answer');
      const adapter = createScriptedAdapter([
        toolTurn([{ callId: 'c1', name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 3, y2: 3 }, terrain: 'mountain', elevation: 1 } }]),
        textTurn('Skipped as asked.'),
      ]);
      const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict' }));
      runner.send('build something');
      await flush();
      runner.send('the forbidden answer');
      await flush();
      const log = useAgentSession.getState().log;
      expect(sent(adapter)).not.toContain('forbidden answer');
      expect(sent(adapter)).toContain('The user chose not to run this call.');
      const job = deriveView(log).jobs[0]!;
      expect(job.asks[0]).toMatchObject({ verdict: 'declined' });
      expect(job.asks[0]!.words).toBeUndefined();
      expect(job.ops.find((op) => op.callId === 'c1')?.status).toBe('skipped');
      expect(job.refusals).toEqual([translateFor('en', 'agent.refusal.note_quoted', { quotes: translateFor('en', 'agent.refusal.quote', { text: 'the forbidden answer' }) })]);
    });

    it('[ASST-19] delivers notes and typed answers silently while the check is unavailable', async () => {
      const adapter = createScriptedAdapter([
        toolTurn([{ callId: 'c1', name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 3, y2: 3 }, terrain: 'mountain', elevation: 1 } }]),
        textTurn('Skipped as asked.'),
      ]);
      const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict' }));
      screening.unavailable = true;
      runner.send('build something');
      await flush();
      runner.send('a smaller hill please');
      await flush();
      const log = useAgentSession.getState().log;
      expect(eventsOf(log).some((e) => e.kind === 'noteRefused')).toBe(false);
      expect(sent(adapter)).toContain('a smaller hill please');
      expect(deriveView(log).jobs[0]!.refusals).toBeUndefined();
    });
  });

  it('send while idle appends an order and drives a scripted text-only turn to done', async () => {
    // Scripts in this file close on a question, which hands back to the user and settles at once.
    const adapter = createScriptedAdapter([textTurn('All set. Want anything changed?')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('build a house');
    await flush();

    const log = useAgentSession.getState().log;
    const events = eventsOf(log);
    expect(events.map((e) => e.kind)).toEqual(['order', 'assistant', 'jobEnd']);
    expect(events[events.length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    expect(deriveView(log).phase).toBe('idle');
    expect(runner.active()).toBe(false);
  });

  it('drives a job on the session port it is handed, leaving the page session alone', async () => {
    const own = createLog();
    const live: (readonly Part[] | null)[] = [];
    const session: SessionPort = {
      log: () => own, watch: () => () => {}, returnNotes: () => {},
      setLive: (parts) => live.push(parts), setChildLive: () => {},
    };
    const adapter = createScriptedAdapter([textTurn('All set. Want anything changed?')]);
    const runner = createRunner(makeCfg({ scripted: adapter, session }));

    runner.send('build a house');
    await flush();

    expect(eventsOf(own).map((e) => e.kind)).toEqual(['order', 'assistant', 'jobEnd']);
    expect(eventsOf(useAgentSession.getState().log)).toEqual([]);
    expect(live.at(-1)).toBeNull();
  });

  it('[ASST-13] send while running queues a steer, never a second runJob', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 1, y2: 1 } }]),
      textTurn('Done now. Anything else?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    runner.send('go faster'); // the first job is still in flight
    await flush();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(eventsOf(log).some((e) => e.kind === 'steer' && e.text === 'go faster')).toBe(true);
    expect(adapter.requests).toHaveLength(2); // both turns of the one job
    expect(deriveView(log).phase).toBe('idle');
  });

  describe('notes', () => {
    const inspect = (callId: string): ScriptedTurn => toolTurn([{ callId, name: 'inspect_region', args: { x1: 0, y1: 0, x2: 1, y2: 1 } }]);
    const words = (text: string): StreamEvent[] => [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }];
    const session = () => useAgentSession.getState();
    const queued = () => deriveView(session().log).queuedSteers.map((s) => s.text);
    const lastJob = () => deriveView(session().log).jobs.at(-1)!;
    /** Runs the microtask queue until the runner has no loop. */
    const settle = async (runner: { active(): boolean }) => { do await flush(); while (runner.active()); };

    it('[ASST-13] reads a note sent while the closing reply arrives before the job ends', async () => {
      const runner = createRunner(makeCfg({
        scripted: createScriptedAdapter([
          () => { runner.send('make the roofs red'); return words('All done. Anything else?'); },
          textTurn('The roofs are red now. Anything else?'),
        ]),
      }));
      runner.send('build a village');
      await settle(runner);

      expect(queued()).toEqual([]);
      expect(lastJob().steerNotes).toEqual(['make the roofs red']);
      expect(lastJob().summary).toBe('The roofs are red now. Anything else?');
      expect(eventsOf(session().log).filter((e) => e.kind === 'jobEnd')).toHaveLength(1);
      expect(session().returnedNotes).toBeNull();
    });

    it('[ASST-13] reads a note sent during the last of the silent turns before the job ends', async () => {
      const silent: ScriptedTurn = { events: [{ t: 'done', stop: 'stop' }] };
      const runner = createRunner(makeCfg({
        scripted: createScriptedAdapter([
          silent, silent,
          () => { runner.send('are you there?'); return [{ t: 'done', stop: 'stop' }]; },
          textTurn('Here. What should I build?'),
        ]),
      }));
      runner.send('build a village');
      await settle(runner);

      expect(lastJob().steerNotes).toEqual(['are you there?']);
      expect(lastJob().summary).toBe('Here. What should I build?');
    });

    it('[ASST-58] never carries a note into the next order\'s job', async () => {
      const adapter = createScriptedAdapter([
        () => { runner.send('make the roofs red'); return words('All done. Anything else?'); },
        textTurn('The roofs are red now. Anything else?'),
        textTurn('A pond it is. Anything else?'),
      ]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('build a village');
      await settle(runner);
      runner.send('add a pond');
      await settle(runner);

      const jobs = deriveView(session().log).jobs;
      expect(jobs.map((job) => job.steerNotes)).toEqual([['make the roofs red'], []]);
      expect(queued()).toEqual([]);
    });

    it.each(['the user stops it', 'another map is opened'] as const)('[ASST-58] hands a note back as text when %s before its job reads it', async (ending) => {
      const leave: Array<() => void> = [];
      const state = makeState(20, 20);
      const exec = makeExecutor(state);
      const deps: AgentToolDeps = {
        getState: () => state, getExecutor: () => exec, getRegion: () => [],
        onMapLeft: (listener) => { leave.push(listener); return () => { leave.splice(leave.indexOf(listener), 1); }; },
      };
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => { release = resolve; });
      const requests: unknown[] = [];
      const held: Adapter = {
        async *stream(request) {
          requests.push(request);
          if (requests.length === 1) {
            await waiting;
            yield { t: 'done', stop: 'aborted' };
            return;
          }
          yield { t: 'text', delta: 'A pond it is. Anything else?' };
          yield { t: 'done', stop: 'stop' };
        },
        async listModels() { return []; },
      };
      const runner = createRunner(makeCfg({ scripted: held, makeToolDeps: () => deps }));
      runner.send('build a village');
      await flush();
      runner.send('make the roofs red');
      runner.send('and the doors blue');
      expect(queued()).toEqual(['make the roofs red', 'and the doors blue']);
      if (ending === 'the user stops it') runner.stop();
      else for (const listener of [...leave]) listener();
      release();
      await settle(runner);

      expect(queued()).toEqual([]);
      expect(session().returnedNotes).toBe('make the roofs red\nand the doors blue');

      runner.send('add a pond');
      await settle(runner);
      // Words after a stop continue the held job as its note; after another map they start an order.
      expect(lastJob().steerNotes).toEqual(ending === 'the user stops it' ? ['add a pond'] : []);
      expect(JSON.stringify(requests.at(-1))).not.toContain('roofs');
      expect(JSON.stringify(requests.at(-1))).not.toContain('doors blue');
    });

    it('[ASST-58] hands a note back when its job ends on an error', async () => {
      const failing: Adapter = {
        async *stream() {
          runner.send('make the roofs red');
          yield { t: 'error', error: { cls: 'auth', detail: 'refused', status: 401 } };
        },
        async listModels() { return []; },
      };
      const runner = createRunner(makeCfg({ scripted: failing }, true));
      runner.send('build a village');
      await settle(runner);

      expect(lastJob().outcome).toBe('incident');
      expect(queued()).toEqual([]);
      expect(session().returnedNotes).toBe('make the roofs red');
    });

    it('[ASST-58] hands back a note the turn allowance leaves unread', async () => {
      const turns = Array.from({ length: MAX_TURNS_DEFAULT - 1 }, (_, i) => inspect(`c${i}`));
      const runner = createRunner(makeCfg({
        scripted: createScriptedAdapter([
          ...turns,
          () => { runner.send('make the roofs red'); return words('Out of turns.'); },
        ]),
      }));
      runner.send('build a village');
      await settle(runner);

      expect(lastJob().outcome).toBe('capped');
      expect(queued()).toEqual([]);
      expect(session().returnedNotes).toBe('make the roofs red');
    });

    it('[ASST-58] hands a note back when its job is stopped before reading it, and Continue does not deliver it', async () => {
      const adapter = createScriptedAdapter([textTurn('Done. Anything else?')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('build a village');
      runner.stop();
      runner.send('make the roofs red');
      await settle(runner);

      expect(deriveView(session().log).phase).toBe('stopped');
      expect(queued()).toEqual([]);
      expect(session().returnedNotes).toBe('make the roofs red');

      runner.resume();
      await settle(runner);
      expect(lastJob().outcome).toBe('done');
      expect(lastJob().steerNotes).toEqual([]);
      expect(JSON.stringify(adapter.requests.at(-1)!.messages)).not.toContain('make the roofs red');
    });

    it('[ASST-12] continues a held job with the words typed to it, and the job reads them', async () => {
      const adapter = createScriptedAdapter([textTurn('Done. Anything else?')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('build a village');
      runner.stop();
      await settle(runner);
      expect(deriveView(session().log).phase).toBe('stopped');

      runner.send('make the roofs red');
      await settle(runner);

      expect(deriveView(session().log).jobs).toHaveLength(1);
      expect(lastJob().outcome).toBe('done');
      expect(lastJob().steerNotes).toEqual(['make the roofs red']);
      expect(JSON.stringify(adapter.requests.at(-1)!.messages)).toContain('make the roofs red');
      expect(session().returnedNotes).toBeNull();
    });

    it('[ASST-58] hands a note straight back where no loop is there to read it', () => {
      append(session().log, { kind: 'order', text: 'build a village', mapContext: '' });
      const runner = createRunner(makeCfg({ scripted: createScriptedAdapter([]) }));
      expect(deriveView(session().log).phase).toBe('thinking');
      runner.send('make the roofs red');

      expect(runner.active()).toBe(false);
      expect(queued()).toEqual([]);
      expect(session().returnedNotes).toBe('make the roofs red');
    });

    it('[ASST-58] keeps the queue empty whenever no loop runs, each note read by its own job or handed back', async () => {
      const OPS = ['send', 'send', 'stop', 'stop', 'resume', 'wait', 'wait'] as const;
      await fc.assert(fc.asyncProperty(steps(fc.constantFrom(...OPS), 14), draws(80), async (ops, tape) => {
        session().clearSession();
        const draw = reader(tape);
        const sent: { text: string; during: number | undefined }[] = [];
        /** Sends words, and remembers them as a note of the job at work unless they start an order. */
        const send = (): void => {
          const view = deriveView(session().log);
          const text = `words ${sent.length}`;
          if (runner.active() || composerRoute(view.phase) !== 'order') sent.push({ text, during: view.current?.orderSeq });
          else sent.push({ text, during: -1 });
          runner.send(text);
        };
        let calls = 0;
        const adapter: Adapter = {
          async *stream() {
            if (draw() < 0.3) send();
            if (draw() < 0.5) yield* words('Done. Anything else?');
            else yield { t: 'done', stop: 'tool-calls', final: [{ callId: `c${calls++}`, name: 'get_map_stats', args: {}, rawArgs: '{}' }] };
          },
          async listModels() { return []; },
        };
        const runner = createRunner(makeCfg({ scripted: adapter }));
        for (const op of ops) {
          if (op === 'send') send();
          else if (op === 'stop') runner.stop();
          else if (op === 'resume') runner.resume();
          else await flush();
          if (!runner.active()) expect(queued(), `after ${op}`).toEqual([]);
        }
        await settle(runner);
        expect(queued()).toEqual([]);

        const view = deriveView(session().log);
        const jobs = view.current ? [...view.jobs, view.current] : view.jobs;
        const returned = session().returnedNotes?.split('\n') ?? [];
        for (const { text, during } of sent) {
          if (during === -1) continue;
          const readBy = jobs.filter((job) => job.steerNotes.includes(text)).map((job) => job.orderSeq);
          expect([...readBy, ...returned.filter((line) => line === text)], text).toHaveLength(1);
          if (readBy.length === 1) expect(readBy[0], `${text} is read by the job it was sent to`).toBe(during);
        }
      }), runs(60));
    });

    it('[ASST-59] takes nothing from an empty send, a held job included', async () => {
      const adapter = createScriptedAdapter([inspect('c1'), textTurn('Done. Anything else?')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      runner.send('   ');
      expect(eventsOf(session().log)).toEqual([]);

      runner.send('build a village');
      runner.stop();
      await settle(runner);
      const before = eventsOf(session().log).length;
      runner.send('');
      runner.send(' \n ');
      await flush();

      expect(eventsOf(session().log)).toHaveLength(before);
      expect(deriveView(session().log).phase).toBe('stopped');
      expect(runner.active()).toBe(false);
    });
  });

  it('send while gated answers the gate with words', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 3, y2: 3 }, terrain: 'mountain', elevation: 1 } }]),
      textTurn('Skipped as asked.'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict' }));

    runner.send('build something');
    await flush();
    expect(deriveView(useAgentSession.getState().log).phase).toBe('gated');

    runner.send('actually, skip it');
    await flush();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).find((e) => e.kind === 'gateAnswered')).toMatchObject({ answer: 'words', words: 'actually, skip it' });
    expect(eventsOf(log).some((e) => e.kind === 'toolResult' && e.callId === 'c1')).toBe(false);
    expect(deriveView(log).phase).toBe('idle');
  });

  it('[ASST-12] words typed while a job is stopped continue the same job as a note', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 1, y2: 1 } }]),
      textTurn('Resumed and done. Anything else?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    runner.stop();
    await flush();

    const log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('stopped');
    expect(runner.active()).toBe(false);
    const seq = deriveView(log).current!.orderSeq;

    runner.send('continue please');
    await flush();

    const events = eventsOf(log);
    expect(events.filter((e) => e.kind === 'order'), 'no second order is filed').toHaveLength(1);
    expect(events.filter((e) => e.kind === 'resumed')).toHaveLength(1);
    expect(events[events.length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    expect(adapter.requests).toHaveLength(2);
    expect(JSON.stringify(adapter.requests[adapter.requests.length - 1])).toContain('continue please');
    expect(deriveView(log).jobs.map((job) => job.orderSeq)).toEqual([seq]);
    expect(deriveView(log).phase).toBe('idle');
  });

  it('[ASST-12] a stop from a cause other than the user holds a running job and records the cause, which the ended job keeps', async () => {
    const adapter = createScriptedAdapter([textTurn('never gets here')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    runner.stop('key-removed');
    await flush();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'paused', by: 'key-removed' });
    expect(deriveView(log).held).toEqual({ why: 'stopped', by: 'key-removed' });

    runner.stop('key-removed');
    expect(eventsOf(log).some((e) => e.kind === 'jobEnd'), 'the held job stays held').toBe(false);

    runner.end();
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'key-removed' });
    expect(deriveView(log).jobs.at(-1)?.stoppedBy, 'the record keeps why it stopped').toBe('key-removed');
  });

  it('[ASST-125] another tab taking the map stops a running job where it stands, and nothing starts or goes on while that tab has the map', async () => {
    const adapter = createScriptedAdapter([textTurn('never gets here'), textTurn('nor here')]);
    let taken = false;
    const runner = createRunner(makeCfg({ scripted: adapter, mapTaken: () => taken }));

    runner.send('go');
    taken = true;
    const ordered = vi.spyOn(useAgentSession.getState(), 'stopOrdered');
    runner.stop('map-taken');
    expect(ordered, 'the session hears the stop as it is ordered, before the loop has left').toHaveBeenCalledWith('map-taken');
    ordered.mockRestore();
    await runner.settled();

    const log = useAgentSession.getState().log;
    expect(runner.active()).toBe(false);
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'paused', by: 'map-taken' });
    expect(deriveView(log).held).toEqual({ why: 'stopped', by: 'map-taken' });

    const before = eventsOf(log).length;
    runner.resume();
    runner.send('carry on');
    await flush();
    expect(runner.active(), 'no job goes on a map nothing saves').toBe(false);
    expect(eventsOf(log)).toHaveLength(before);
    expect(useAgentSession.getState().returnedNotes, 'the typed words go back to the field').toBe('carry on');

    taken = false;
    runner.resume();
    await runner.settled();
    expect(eventsOf(log).some((e) => e.kind === 'resumed'), 'once the tab has its map back the job continues').toBe(true);
  });

  it('[ASST-05] a key removed under a job the user had stopped leaves that job as the user stopped it', async () => {
    const adapter = createScriptedAdapter([textTurn('never gets here')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    runner.stop();
    await flush();
    const log = useAgentSession.getState().log;
    const before = eventsOf(log).length;

    runner.stop('key-removed');
    expect(eventsOf(log)).toHaveLength(before);
    expect(deriveView(log).held).toEqual({ why: 'stopped' });
  });

  it('stop() on a session holding nothing appends nothing at all', async () => {
    const adapter = createScriptedAdapter([textTurn('done')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.stop();
    expect(eventsOf(useAgentSession.getState().log)).toHaveLength(0);

    runner.send('go');
    await flush();
    const before = eventsOf(useAgentSession.getState().log).length;
    runner.stop();
    expect(eventsOf(useAgentSession.getState().log)).toHaveLength(before);
  });

  it('[ASST-12] Stop holds a job that waits on an approval, and the write is asked about again when the job continues', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 3, y2: 3 }, terrain: 'mountain', elevation: 1 } }]),
      textTurn('carried on'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict' }));

    runner.send('build something');
    await flush();
    const log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('gated');

    runner.stop();
    await flush();
    expect(deriveView(log).phase).toBe('stopped');
    expect(runner.active()).toBe(false);
    expect(eventsOf(log).some((e) => e.kind === 'toolResult'), 'the write never ran').toBe(false);

    runner.resume();
    await flush();
    expect(deriveView(log).phase).toBe('gated');
    answerGate(log, pendingGate(log)!.gateId, 'allow');
    await flush();
    expect(eventsOf(log).find((e) => e.kind === 'toolResult')).toMatchObject({ callId: 'c1', isError: false });
    expect(deriveView(log).phase).toBe('idle');
    expect(adapter.requests, 'the turn that asked is not requested twice').toHaveLength(2);
  });

  /**
   * Oversight is read at each gate decision, not at launch: `runner-host.ts` mutates the config in
   * place. A function turn makes the change after the first write settles and before the second.
   */
  const writeCall = (callId: string, x: number): ScriptedTurn => toolTurn([{
    callId,
    name: 'paint_terrain',
    args: { rect: { x1: x, y1: 2, x2: x + 1, y2: 3 }, terrain: 'mountain', elevation: 1 },
  }]);
  const eventsOfTurn = (turn: ScriptedTurn): StreamEvent[] => (turn as { events: StreamEvent[] }).events;

  it('[ASST-15] tightening oversight mid-run gates the NEXT write', async () => {
    const cfg = makeCfg({ oversight: 'yolo' });
    cfg.scripted = createScriptedAdapter([
      writeCall('c1', 2),
      () => { cfg.oversight = 'strict'; return eventsOfTurn(writeCall('c2', 6)); },
      textTurn('all done'),
    ]);
    const runner = createRunner(cfg);

    runner.send('build something');
    await flush();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).some((e) => e.kind === 'toolResult' && e.callId === 'c1')).toBe(true);
    expect(deriveView(log).phase).toBe('gated');
    expect(pendingGate(log)?.callId).toBe('c2');
  });

  it('loosening oversight mid-run stops asking', async () => {
    const cfg = makeCfg({ oversight: 'strict' });
    cfg.scripted = createScriptedAdapter([
      writeCall('c1', 2),
      writeCall('c2', 6),
      textTurn('all done'),
    ]);
    const runner = createRunner(cfg);

    runner.send('build something');
    await flush();
    const log = useAgentSession.getState().log;
    expect(pendingGate(log)?.callId).toBe('c1');

    cfg.oversight = 'yolo';
    answerGate(log, pendingGate(log)!.gateId, 'allow');
    await flush();

    expect(eventsOf(log).some((e) => e.kind === 'toolResult' && e.callId === 'c2')).toBe(true);
    expect(eventsOf(log).filter((e) => e.kind === 'gateAsked')).toHaveLength(1);
    expect(deriveView(log).phase).toBe('idle');
  });

  it('[ASST-04] a throw during the job redacts a leaked key before it reaches the incident', async () => {
    const leak = 'sk-abcdefghijklmnopqrstuvwx';
    // An adapter's `stream()` contract never throws, but a buggy one can, quoting request details.
    const throwingAdapter: Adapter = {
      async *stream() {
        throw new Error(`network failure, key=${leak} rejected`);
      },
      async listModels() {
        return [];
      },
    };
    const runner = createRunner(makeCfg({ scripted: throwingAdapter }));

    runner.send('go');
    await flush();

    const log = useAgentSession.getState().log;
    const incident = eventsOf(log).find((e) => e.kind === 'incident');
    expect(incident).toBeDefined();
    const detail = (incident as unknown as { error: { detail: string } }).error.detail;
    expect(detail).not.toContain(leak);
    expect(detail).toContain('<redacted-key>');
    expect(runner.active()).toBe(false);
  });

  it('a region-split provider (zhipu, region 1) builds its adapter against the CN base URL', async () => {
    const runner = createRunner(makeCfg({ providerId: 'zhipu', apiKey: 'zhipu-key', region: 1 }));

    runner.send('go');
    // The SDK adapter is constructed on the first request, once its module has loaded.
    await vi.waitFor(() => expect(openAiCtorMock).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: 'https://open.bigmodel.cn/api/paas/v4' }),
    ));
    runner.stop();
    await flush();
  });

  it('send writes the real, non-empty map context onto the order event', async () => {
    const factory = makeToolDepsFactory();
    let captured: AgentToolDeps | undefined;
    const makeToolDeps = vi.fn((): AgentToolDeps => {
      captured = factory();
      return captured;
    });
    const adapter = createScriptedAdapter([textTurn('ok')]);
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps }));

    runner.send('build a house');
    await flush();

    const log = useAgentSession.getState().log;
    const order = eventsOf(log).find((e) => e.kind === 'order');
    expect(order).toBeDefined();
    const mapContext = (order as unknown as { mapContext: string }).mapContext;
    expect(mapContext).not.toBe('');
    expect(captured).toBeDefined();
    expect(mapContext).toBe(buildMapContext(captured!.getState(), captured!.getRegion(), captured!));
  });

  it('send stamps the filed region onto the order event when the store has a painted region, and omits it for an empty one', async () => {
    const factory = makeToolDepsFactory();
    const paintedCells = [{ x: 2, y: 3 }, { x: 5, y: 9 }];
    const makeToolDepsWithRegion = (): AgentToolDeps => ({ ...factory(), getRegion: () => paintedCells });

    const adapter1 = createScriptedAdapter([textTurn('ok')]);
    const runner1 = createRunner(makeCfg({ scripted: adapter1, makeToolDeps: makeToolDepsWithRegion }));
    runner1.send('build a house');
    await flush();
    const order1 = eventsOf(useAgentSession.getState().log).find((e) => e.kind === 'order');
    expect(order1).toMatchObject({ region: { count: 2, x1: 2, y1: 3, x2: 5, y2: 9 } });

    useAgentSession.getState().clearSession();
    const adapter2 = createScriptedAdapter([textTurn('ok')]);
    const runner2 = createRunner(makeCfg({ scripted: adapter2 })); // default factory: getRegion() => []
    runner2.send('build a house');
    await flush();
    const order2 = eventsOf(useAgentSession.getState().log).find((e) => e.kind === 'order');
    expect((order2 as { region?: unknown } | undefined)?.region).toBeUndefined();
  });

  it('[ASST-26] another map taking the place of the one a job launched on stops it, with no request after', async () => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const adapter: Adapter = {
      async *stream() {
        await waiting;
        yield { t: 'text', delta: 'too late' };
        yield { t: 'done', stop: 'stop' };
      },
      async listModels() { return []; },
    };
    const leave: Array<() => void> = [];
    const state = makeState(20, 20);
    const exec = makeExecutor(state);
    const deps: AgentToolDeps = {
      getState: () => state, getExecutor: () => exec, getRegion: () => [],
      onMapLeft: (listener) => { leave.push(listener); return () => { leave.splice(leave.indexOf(listener), 1); }; },
    };
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps: () => deps }));
    runner.send('go');
    await flush();
    expect(runner.active()).toBe(true);
    for (const listener of [...leave]) listener();
    release();
    await flush();
    const log = useAgentSession.getState().log;
    expect(eventsOf(log)[eventsOf(log).length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'map-left' });
    expect(deriveView(log).jobs.at(-1)?.stoppedBy, 'the panel reads why it stopped').toBe('map-left');
    expect(JSON.stringify(eventsOf(log)), 'nothing the provider said after the swap lands').not.toContain('too late');
    expect(runner.active()).toBe(false);
    expect(leave, 'the watch ends with the job').toHaveLength(0);
  });

  it('[ASST-12] Stop holds a running job at once with no request after, and End ends the held job', async () => {
    const adapter = createScriptedAdapter([textTurn('never gets here')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    runner.stop();
    await flush();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'paused' });
    expect(deriveView(log).phase).toBe('stopped');
    expect(deriveView(log).held).toEqual({ why: 'stopped' });
    expect(adapter.requests).toHaveLength(0);
    expect(runner.active()).toBe(false);

    const held = eventsOf(log).length;
    runner.stop();
    expect(eventsOf(log), 'Stop has one effect: a held job takes none').toHaveLength(held);

    runner.end();
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'jobEnd', outcome: 'aborted' });
    expect(deriveView(log).phase).toBe('ended');
    expect(deriveView(log).held).toBeUndefined();

    runner.stop();
    runner.resume();
    await flush();
    expect(eventsOf(log).filter((e) => e.kind === 'jobEnd'), 'an ended job is neither ended twice nor continued').toHaveLength(1);
    expect(adapter.requests).toHaveLength(0);

    runner.send('a new request');
    await flush();
    expect(eventsOf(log).filter((e) => e.kind === 'order'), 'words after it are a new order').toHaveLength(2);
  });

  it('[ASST-12] Stop holds a job that waits to retry, and no retry follows', async () => {
    vi.useFakeTimers();
    const adapter = createScriptedAdapter([
      { error: { cls: 'rate-limit', detail: 'slow down', retryAfterMs: 30000 } },
      textTurn('Done after the retry. Anything else?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    await flush();
    const log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('retrying');

    runner.stop();
    await flush();
    expect(deriveView(log).phase).toBe('stopped');
    expect(runner.active()).toBe(false);
    await vi.advanceTimersByTimeAsync(60000);
    expect(adapter.requests).toHaveLength(1);
  });

  /** The dock's countdown calls `retryNow()` to cut the backoff short, so it resolves the pending
   *  sleep without the clock advancing. */
  it('retryNow() during the retry backoff lets the job finish without advancing fake time', async () => {
    vi.useFakeTimers();
    const adapter = createScriptedAdapter([
      { error: { cls: 'rate-limit', detail: 'slow down', retryAfterMs: 30000 } },
      textTurn('Done after the retry. Anything else?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('go');
    await flush();

    let log = useAgentSession.getState().log;
    expect(eventsOf(log).some((e) => e.kind === 'retry')).toBe(true);
    expect(deriveView(log).phase).toBe('retrying');

    runner.retryNow();
    await flush();

    log = useAgentSession.getState().log;
    const events = eventsOf(log);
    expect(events[events.length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    expect(adapter.requests).toHaveLength(2);
    expect(runner.active()).toBe(false);
  });

  it('a second send in the same tick as the first yields one order event (reentry joins)', async () => {
    const adapter = createScriptedAdapter([textTurn('Where should the house go?')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('build a house'); // a double click: both calls fire before any await runs
    runner.send('build a house');
    await flush();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(adapter.requests).toHaveLength(1);
  });

  it('a reload with a leftover unresolved call executes it once even under a rapid double send', async () => {
    const { log } = useAgentSession.getState();
    const toolDeps = makeToolDepsFactory()();
    const exec = toolDeps.getExecutor();
    const before = exec.historyDepth();
    const args = { rect: { x1: 2, y1: 2, x2: 3, y2: 3 }, terrain: 'mountain', elevation: 1 };

    // What a page reload leaves: an order, a turn with one unresolved write call, and the persisted
    // layer's synthetic pause tail.
    append(log, { kind: 'order', text: 'build something', mapContext: '' });
    append(log, {
      kind: 'assistant',
      parts: [{ kind: 'tool', callId: 'c1', name: 'paint_terrain', input: args, argsDone: true }],
      stop: 'tool-calls',
    });
    append(log, { kind: 'paused' });

    const adapter = createScriptedAdapter([textTurn('continued and done')]);
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps: () => toolDeps }));

    runner.send('continue'); // a double click
    runner.send('continue');
    await flush();

    const events = eventsOf(log);
    expect(events.filter((e) => e.kind === 'resumed')).toHaveLength(1);
    expect(events.filter((e) => e.kind === 'toolResult' && e.callId === 'c1')).toHaveLength(1);
    expect(exec.historyDepth()).toBe(before + 1);
    expect(events[events.length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
  });

  it('delegate_task is really wired: the child runs on the SAME adapter, and under strict oversight its write gate mirrors onto the parent log', async () => {
    // `launch()` hands one adapter to both the parent loop and the delegated child, so the script
    // runs in asking order: the parent's delegate call, the child's two turns, the parent's close.
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'd1', name: 'delegate_task', args: { label: 'hill', x1: 0, y1: 0, x2: 9, y2: 9, goal: 'raise a small hill' } }]),
      toolTurn([{ callId: 'c1', name: 'draw_area', args: { x: 2, y: 2, reads_as: 'a hill', rows: ['11', '11'] } }]),
      textTurn('child done'),
      textTurn('All set with the helper task.'),
    ]);
    // A map wider than one district, so the lead is offered helpers.
    const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict', makeToolDeps: makeToolDepsFactory(80) }));

    runner.send('get some help');
    await flush();

    // delegate_task is itself a write tool, so strict oversight gates it first.
    let log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('gated');
    const gate1 = pendingGate(log);
    expect(gate1).toBeDefined();
    answerGate(log, gate1!.gateId, 'allow');
    await flush();

    // The child's write is gated on its own log and mirrored onto the parent's (`bridgeChildGates`).
    log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('gated');
    const gate2 = pendingGate(log);
    expect(gate2).toBeDefined();
    expect(gate2!.gateId).not.toBe(gate1!.gateId);
    expect(gate2!.summary).toContain(translateFor('en', 'agent.verb_draw_area'));
    answerGate(log, gate2!.gateId, 'allow');
    await flush();

    log = useAgentSession.getState().log;
    const events = eventsOf(log);
    const delegateResult = events.find((e) => e.kind === 'toolResult' && e.callId === 'd1');
    expect(delegateResult).toMatchObject({ isError: false });
    expect(delegateResult?.kind === 'toolResult' && delegateResult.content).toContain('child done');
    expect(events[events.length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    expect(deriveView(log).phase).toBe('idle');
    expect(runner.active()).toBe(false);
    expect(adapter.requests).toHaveLength(4);
  });

  it('[ASST-66] a hand-over that runs for minutes with no event of the lead reads executing with its helper at work, with no stall', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const script = createScriptedAdapter([
      toolTurn([{ callId: 'd1', name: 'delegate_task', args: { label: 'hill', x1: 0, y1: 0, x2: 9, y2: 9, goal: 'raise a small hill' } }]),
      toolTurn([{ callId: 'c1', name: 'draw_area', args: { x: 2, y: 2, reads_as: 'a hill', rows: ['11', '11'] } }]),
      textTurn('child done'),
      textTurn('All set with the helper task. Anything else?'),
    ]);
    // The helper's second request gets no answer until the test lets it through.
    const adapter: Adapter = {
      async *stream(request, signal) {
        if (script.requests.length === 2) await held;
        yield* script.stream(request, signal);
      },
      listModels: (signal) => script.listModels(signal),
    };
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps: makeToolDepsFactory(80) }));

    runner.send('get some help');
    await flush();

    const working = useAgentSession.getState();
    const view = panelView(working);
    expect(eventsOf(working.log).map((e) => e.kind)).toEqual(['order', 'assistant', 'checkpoint']);
    expect(view.phase).toBe('executing');
    expect(stallReading(view, working.liveAt, Date.now() + 5 * 60_000)).toBeNull();
    const helper = helperOf(view.current!.ops[0]!, helperViews(working))!;
    expect(helper).toMatchObject({ label: 'hill', state: 'thinking', turn: { n: 2, of: SUBAGENT_MAX_TURNS } });
    expect(helper.ops.map((op) => [op.name, op.status])).toEqual([['draw_area', 'ok']]);

    release();
    await flush();
    const settled = useAgentSession.getState();
    expect(panelView(settled).phase).toBe('idle');
    // The helper's steps stay with the step that briefed it once the job has ended.
    expect(helperViews(settled)).toEqual({});
    expect(helperOf(panelView(settled).jobs[0]!.ops[0]!, helperViews(settled))).toMatchObject({ label: 'hill', state: 'done', ops: [{ name: 'draw_area' }] });
  });

  it('clearSession mid-run orphans the job safely: it stops on the OLD log, runs no further tool, and a fresh send on the NEW log starts cleanly', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 3, y2: 3 }, terrain: 'mountain', elevation: 1 } }]),
      textTurn('should never run'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict' }));

    runner.send('build something');
    await flush();

    const oldLog = useAgentSession.getState().log;
    expect(deriveView(oldLog).phase).toBe('gated');
    expect(runner.active()).toBe(true);

    useAgentSession.getState().clearSession();
    await flush();

    const oldEvents = eventsOf(oldLog);
    expect(oldEvents[oldEvents.length - 1]).toMatchObject({ kind: 'paused' });
    expect(oldEvents.some((e) => e.kind === 'toolResult')).toBe(false);
    expect(adapter.requests).toHaveLength(1);
    expect(runner.active()).toBe(false);

    const newLog = useAgentSession.getState().log;
    expect(newLog).not.toBe(oldLog);
    expect(eventsOf(newLog)).toHaveLength(0);

    const adapter2 = createScriptedAdapter([textTurn('Fresh and clean. What shall I build?')]);
    const runner2 = createRunner(makeCfg({ scripted: adapter2 }));
    runner2.send('start again');
    await flush();

    const events2 = eventsOf(useAgentSession.getState().log);
    expect(events2.map((e) => e.kind)).toEqual(['order', 'assistant', 'jobEnd']);
    expect(events2[events2.length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    expect(runner2.active()).toBe(false);
  });

  it('[ASST-11] a composed strict-oversight + region-lock job: the gated write straying outside the region is refused with OUT OF REGION, detail.regionBlocked, and no change outside the region', async () => {
    const state = makeState(20, 20);
    const exec = makeExecutor(state);
    const region: { x: number; y: number }[] = [];
    for (let y = 1; y <= 4; y++) for (let x = 1; x <= 4; x++) region.push({ x, y });
    const toolDeps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => region };
    const before = exec.historyDepth();

    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 9, y2: 9 }, terrain: 'mountain', elevation: 1 } }]),
      textTurn('done'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict', makeToolDeps: () => toolDeps }));

    runner.send('paint a big square');
    await flush();

    let log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('gated');
    const gate = pendingGate(log);
    expect(gate).toBeDefined();
    answerGate(log, gate!.gateId, 'allow'); // the gate says yes; the region rule still says no
    await flush();

    log = useAgentSession.getState().log;
    const toolResult = eventsOf(log).find((e) => e.kind === 'toolResult' && e.callId === 'c1') as
      { content: string; isError: boolean; detail?: { regionBlocked?: boolean } } | undefined;
    expect(toolResult).toBeDefined();
    expect(toolResult!.isError).toBe(true);
    expect(toolResult!.content).toContain('OUT OF REGION');
    expect(toolResult!.content).toContain('(1,1)-(4,4)');
    expect(toolResult!.detail?.regionBlocked).toBe(true);
    expect(state.cells[9]![9]!.terrain).toBeNull();
    expect(state.cells[2]![2]!.terrain).toBeNull(); // all or nothing: the in-region part never landed either
    expect(exec.historyDepth()).toBe(before);
    expect(deriveView(useAgentSession.getState().log).phase).toBe('idle');
  });
});

/**
 * The panel mutates the runner's config in place, but `launch()` builds the adapter and copies the
 * model out, so a connection change applies from the next order. A mid-job swap would feed one
 * model's signed thinking blocks to another. Oversight is the exception (see the gate tests above).
 */
describe('exec/runner: a running job keeps the connection it launched with', () => {
  /** A three-turn job, so there are later turns for a mid-run change to reach. */
  function threeTurnJob(): ScriptedTurn[] {
    return [
      toolTurn([{ callId: 'c1', name: 'get_map_stats', args: {} }]),
      toolTurn([{ callId: 'c2', name: 'get_map_stats', args: {} }]),
      textTurn('Measured twice. Anything else?'),
    ];
  }

  it('[ASST-14] sends every turn of the job on the launch model, however the armed one moves', async () => {
    const adapter = createScriptedAdapter(threeTurnJob());
    const cfg = makeCfg({ scripted: adapter, model: 'model-a' });
    const runner = createRunner(cfg);

    runner.send('go');
    cfg.model = 'model-b'; // armed while the first turn is in flight
    await flush();

    expect(adapter.requests.map((r) => r.model)).toEqual(['model-a', 'model-a', 'model-a']);
    expect(runner.active()).toBe(false);
  });

  it('[ASST-14] gives the next order the newly armed model, so the change is applied and not dropped', async () => {
    const adapter = createScriptedAdapter([...threeTurnJob(), textTurn('Second order done. Anything else?')]);
    const cfg = makeCfg({ scripted: adapter, model: 'model-a' });
    const runner = createRunner(cfg);

    runner.send('first order');
    cfg.model = 'model-b';
    await flush();
    runner.send('second order');
    await flush();

    expect(adapter.requests.map((r) => r.model)).toEqual(['model-a', 'model-a', 'model-a', 'model-b']);
  });

  it('reports the launch connection while the job runs, and nothing once it settles', async () => {
    const adapter = createScriptedAdapter(threeTurnJob());
    const cfg = makeCfg({
      scripted: adapter, model: 'model-a', providerId: 'custom', customBaseUrl: 'https://gw.example/v1',
    });
    const runner = createRunner(cfg);

    expect(runner.connection()).toBeUndefined();
    runner.send('go');
    expect(runner.connection()).toEqual({ providerId: 'custom', model: 'model-a', customBaseUrl: 'https://gw.example/v1' });

    // The armed connection moves and the launched one does not, so a settings card can show both.
    cfg.model = 'model-b';
    cfg.customBaseUrl = 'https://other.example/v1';
    expect(runner.connection()).toEqual({ providerId: 'custom', model: 'model-a', customBaseUrl: 'https://gw.example/v1' });

    await flush();
    expect(runner.connection()).toBeUndefined();
  });

  it('builds the adapter once per job, so a mid-run endpoint edit reaches only the next one', async () => {
    openAiCtorMock.mockClear();
    const cfg = makeCfg({ providerId: 'custom', customBaseUrl: 'https://first.example/v1', model: 'm' });
    const runner = createRunner(cfg);

    runner.send('first order');
    cfg.customBaseUrl = 'https://second.example/v1';
    await vi.waitFor(() => expect(runner.active()).toBe(false));
    runner.send('second order');
    await vi.waitFor(() => expect(openAiCtorMock).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(runner.active()).toBe(false));

    expect(openAiCtorMock.mock.calls.map((c) => (c[0] as { baseURL?: string }).baseURL))
      .toEqual(['https://first.example/v1', 'https://second.example/v1']);
  });
});

/** Stop holds a running job at once, whatever it was doing; work not yet started stays unstarted. */
describe('Stop holds the running job where it stands', () => {
  const paint = (callId: string, x: number): ScriptedTurn => toolTurn([{
    callId,
    name: 'paint_terrain',
    args: { rect: { x1: x, y1: 2, x2: x + 1, y2: 3 }, terrain: 'mountain', elevation: 1 },
  }]);
  const streamOf = (turn: ScriptedTurn): StreamEvent[] => (turn as { events: StreamEvent[] }).events;

  it('[ASST-12] cuts a turn that is streaming before its calls run, and Continue carries the same job on', async () => {
    const adapter = createScriptedAdapter([
      () => { runner.stop(); return streamOf(paint('c1', 2)); },
      paint('c2', 6),
      textTurn('all done'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('build something');
    await flush();

    const log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('stopped');
    expect(eventsOf(log).some((e) => e.kind === 'toolResult'), 'the call had not started').toBe(false);
    expect(adapter.requests, 'nothing is requested after the stop').toHaveLength(1);
    expect(runner.active()).toBe(false);
    const seq = deriveView(log).current!.orderSeq;

    runner.resume();
    await flush();
    expect(deriveView(log).phase).toBe('idle');
    expect(eventsOf(log).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(deriveView(log).jobs.at(-1)).toMatchObject({ orderSeq: seq, outcome: 'done' });
    expect(eventsOf(log).some((e) => e.kind === 'toolResult' && e.callId === 'c2')).toBe(true);
    expect(JSON.stringify(adapter.requests[1]!.messages), 'the model is told the job was stopped and continued')
      .toContain('The user stopped the job here and has now continued it');
  });

  it('holds between two calls of one turn, and the second never runs', async () => {
    const runner = createRunner(makeCfg({
      scripted: createScriptedAdapter([
        { events: [{ t: 'done', stop: 'tool-calls', final: [
          { callId: 'c1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 1, y2: 1 }, rawArgs: '{}' },
          { callId: 'c2', name: 'inspect_region', args: { x1: 2, y1: 2, x2: 3, y2: 3 }, rawArgs: '{}' },
        ] }] },
        textTurn('carried on'),
      ]),
    }));

    runner.send('look around');
    // Two microtasks let the first call resolve before the press lands.
    await Promise.resolve();
    await Promise.resolve();
    runner.stop();
    await flush();

    const log = useAgentSession.getState().log;
    expect(deriveView(log).phase).toBe('stopped');
    const ran = eventsOf(log)
      .filter((e) => e.kind === 'toolResult')
      .map((e) => (e as unknown as { callId: string }).callId);
    expect(ran).not.toContain('c2');
  });

  it('[ASST-12] a job stopped while it thinks, however often, goes on when continued and is sent no reminder about silence', async () => {
    const thinking = (): StreamEvent[] => { runner.stop(); return [{ t: 'reasoning', delta: 'weighing where to start' }, { t: 'done', stop: 'stop' }]; };
    const adapter = createScriptedAdapter([thinking, thinking, thinking, textTurn('all done')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('build something');
    await flush();
    const log = useAgentSession.getState().log;
    for (let stops = 1; stops < 3; stops++) {
      expect(deriveView(log).phase).toBe('stopped');
      runner.resume();
      await flush();
    }
    expect(deriveView(log).phase).toBe('stopped');
    runner.resume();
    await flush();

    expect(adapter.requests, 'the continued job asks the model again').toHaveLength(4);
    expect(deriveView(log).jobs.at(-1)).toMatchObject({ outcome: 'done', kind: 'answer', summary: 'all done' });
    const notes = adapter.requests.map((request) => JSON.stringify(request.messages));
    expect(notes.filter((text) => text.includes(emptyTurnNudge(1)!) || text.includes(reasoningOnlyNudge(1)!)), 'a turn the user cut is not the model saying nothing').toEqual([]);
  });
});

describe('the annotations layer while a job builds', () => {
  const editor = () => useEditorStore.getState();
  const shown = () => editor().gridState!.annotations?.visible !== false;
  const TREE = 'tree-ginkgo';
  const tree = (callId: string, x: number) => ({ callId, name: 'place_object', args: { catalogId: TREE, x, y: 5 } });
  const zone = (callId: string, x: number) => ({ callId, name: 'set_annotation', args: { kind: 'zone', tag: null, cells: [{ x, y: 12 }, { x: x + 1, y: 12 }] } });
  /** What the job's record says was done to the layer, in order. */
  const moves = () => eventsOf(useAgentSession.getState().log).flatMap((e) => (e.kind === 'annotationsLayer' ? [`${e.shown ? 'shown' : 'hidden'} by ${e.by}`] : []));
  const results = () => eventsOf(useAgentSession.getState().log).flatMap((e) => (e.kind === 'toolResult' ? [`${e.name} ${e.isError ? 'failed' : 'ok'}`] : []));

  /** Lets the job in flight run to its next wait: real tools take more than one drain. */
  const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await flush(); };
  const live = (turns: ScriptedTurn[]) => createRunner(makeCfg({
    scripted: createScriptedAdapter(turns), makeToolDeps: () => makeToolDeps({ vision: false, session: agentSessionPort }),
  }));

  async function runJob(turns: ScriptedTurn[]): Promise<void> {
    live(turns).send('build a grove');
    await settle();
  }

  beforeEach(async () => {
    editor().initMap(makeTemplate(20, 20), createDefaultRegistry());
    editor().setRegion([], 'agent');
    // A plan the user can see stands on the map before the job.
    const seeded = await executeToolCall(
      { id: 'seed', name: 'set_annotation', input: { kind: 'zone', tag: null, cells: [{ x: 2, y: 2 }] } }, makeToolDeps({ vision: false, session: agentSessionPort }),
    );
    expect(seeded.isError).toBe(false);
  });

  it('[ASST-84] hides the annotations as the job\'s first edit lands, says so in its record, and leaves them hidden at its end', async () => {
    await runJob([toolTurn([zone('z1', 4)]), toolTurn([tree('t1', 3)]), textTurn('A grove stands.')]);
    expect(results()).toEqual(['set_annotation ok', 'place_object ok']);
    expect(shown(), 'the layer is hidden once the job has built').toBe(false);
    expect(moves()).toEqual(['hidden by job']);
  });

  it('[ASST-84] leaves the annotations showing in a job that only draws annotations or answers', async () => {
    await runJob([toolTurn([zone('z1', 4)]), textTurn('The plan is drawn.')]);
    expect(shown()).toBe(true);
    expect(moves()).toEqual([]);
  });

  it('[ASST-84] shows them again for the job\'s own annotation edit and hides them again at its next edit', async () => {
    await runJob([toolTurn([tree('t1', 3)]), toolTurn([zone('z1', 4)]), toolTurn([tree('t2', 8)]), textTurn('Done.')]);
    expect(results(), 'the layer the job put away does not fail its own annotation edit').toEqual(['place_object ok', 'set_annotation ok', 'place_object ok']);
    expect(moves()).toEqual(['hidden by job', 'shown by job', 'hidden by job']);
    expect(shown()).toBe(false);
  });

  it('[ASST-23] keeps a layer the user hid hidden, and the assistant\'s annotation edit fails as before', async () => {
    editor().setAnnotationsVisible(false);
    await runJob([toolTurn([tree('t1', 3)]), toolTurn([zone('z1', 4)]), textTurn('Done.')]);
    expect(results()).toEqual(['place_object ok', 'set_annotation failed']);
    expect(shown()).toBe(false);
    expect(moves(), 'a layer the user hid is the user\'s').toEqual(['hidden by user']);
  });

  it('[ASST-84] leaves the annotations as the user set them once the user shows them during the job, a continued job included', async () => {
    const eventsOfTurn = (turn: ScriptedTurn): StreamEvent[] => (turn as { events: StreamEvent[] }).events;
    const second = (): StreamEvent[] => { editor().setAnnotationsVisible(true); return eventsOfTurn(toolTurn([tree('t2', 8)])); };
    const stopped = (): StreamEvent[] => { runner.stop(); return [{ t: 'reasoning', delta: 'what next' }, { t: 'done', stop: 'stop' }]; };
    const runner = live([toolTurn([tree('t1', 3)]), second, stopped, toolTurn([tree('t3', 12)]), textTurn('Done.')]);
    runner.send('build a grove');
    await settle();
    expect(deriveView(useAgentSession.getState().log).phase).toBe('stopped');
    runner.resume();
    await settle();
    expect(results()).toEqual(['place_object ok', 'place_object ok', 'place_object ok']);
    expect(shown()).toBe(true);
    expect(moves()).toEqual(['hidden by job', 'shown by user']);
  });

  it('[ASST-84] ends a job the user ordered to show the annotations with them shown, whatever it builds after', async () => {
    const show = { callId: 'a1', name: 'run_app_action', args: { id: 'view.annotations', args: { on: true } } };
    await runJob([toolTurn([tree('t1', 3)]), textTurn('Done.')]);
    expect(shown()).toBe(false);
    await runJob([toolTurn([show]), toolTurn([tree('t2', 8)]), textTurn('The annotations are shown.')]);
    expect(results().slice(1)).toEqual(['run_app_action ok', 'place_object ok']);
    expect(shown(), 'the edit after the order does not hide them again').toBe(true);
    expect(moves()).toEqual(['hidden by job', 'shown by user']);

    await runJob([toolTurn([tree('t3', 12)]), textTurn('Done.')]);
    expect(shown(), 'the next job that builds hides them as any does').toBe(false);
  });

  it('[ASST-84] shows the annotations again at a rewind of the job to its start', async () => {
    await runJob([toolTurn([tree('t1', 3)]), textTurn('Done.')]);
    expect(shown()).toBe(false);
    expect(takeBackJob(deriveView(useAgentSession.getState().log).jobs.at(-1)!)).toBe(true);
    expect(shown(), 'a job taken back whole leaves the layer as it found it').toBe(true);
  });
});

/** A session adopted from storage can hold an `order` that nothing ended and no loop runs, so Stop
 *  and Continue act on the log directly. */
describe('a held job and the map it was ordered on', () => {
  /** Tool deps of a map with template id `id`, counting how often the map is read. */
  function mapDeps(id: string): AgentToolDeps & { reads: number } {
    const state = makeState(20, 20);
    state.template = { ...state.template, id };
    const exec = makeExecutor(state);
    const deps = {
      reads: 0,
      getState: () => { deps.reads++; return state; }, getExecutor: () => exec, getRegion: () => [],
      onMapLeft: () => () => {},
    };
    return deps;
  }
  const QUOTA: ScriptedTurn = { error: { cls: 'quota', detail: 'no credit' } };
  const session = () => useAgentSession.getState();
  const last = () => deriveView(session().log).jobs.at(-1)!;

  /** A runner on map A whose job is held (by Stop, at its allowance or on an error), then map B opened in its place. */
  async function heldThenAnotherMap(turns: ScriptedTurn[], hold: 'stop' | 'run') {
    const maps = { a: mapDeps('map-a'), b: mapDeps('map-b') };
    let open = maps.a;
    const adapter = createScriptedAdapter(turns);
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps: () => open }));
    runner.send('build a village');
    if (hold === 'stop') runner.stop();
    await flush();
    expect(deriveView(session().log).held).toBeDefined();
    open = maps.b;
    return { runner, adapter, maps, requests: adapter.requests.length };
  }

  it.each([
    ['the user stopped', [textTurn('never')], 'stop'],
    ['held on an error', [QUOTA, textTurn('Carried on.')], 'run'],
  ] as const)('[ASST-26] Continue settles a job %s once another map is open, and nothing of it runs there', async (_name, turns, hold) => {
    const { runner, adapter, maps, requests } = await heldThenAnotherMap([...turns], hold);
    const reads = maps.b.reads;

    runner.resume();
    await flush();

    expect(adapter.requests, 'the job of map-a asks nothing over map-b').toHaveLength(requests);
    expect(runner.active()).toBe(false);
    expect(eventsOf(session().log).some((e) => e.kind === 'resumed')).toBe(false);
    expect(last()).toMatchObject({ mapId: 'map-a', outcome: 'aborted', stoppedBy: 'map-left' });
    expect(deriveView(session().log).held).toBeUndefined();
    expect(maps.b.reads - reads, 'only the check of which map is open reads it').toBeLessThanOrEqual(1);

    runner.resume();
    await flush();
    expect(adapter.requests, 'an ended job is not continued').toHaveLength(requests);
  });

  it('[ASST-26] words typed to a job another map replaced settle it and start an order on the open map', async () => {
    const { runner, adapter, requests } = await heldThenAnotherMap([textTurn('never'), textTurn('A pond it is.')], 'stop');

    runner.send('add a pond');
    await flush();

    const view = deriveView(session().log);
    expect(view.jobs.map((job) => [job.mapId, job.outcome, job.stoppedBy])).toEqual([['map-a', 'aborted', 'map-left'], ['map-b', 'done', undefined]]);
    expect(view.jobs[1]!.orderText).toBe('add a pond');
    expect(view.jobs[1]!.steerNotes).toEqual([]);
    expect(JSON.stringify(adapter.requests[requests]!.messages)).toContain('add a pond');
    expect(eventsOf(session().log).some((e) => e.kind === 'resumed'), 'nothing of the first job is continued').toBe(false);
  });

  it('[ASST-26] another map opening settles the held job at once, and End on it says the same', async () => {
    const first = await heldThenAnotherMap([textTurn('never')], 'stop');
    first.runner.mapChanged();
    expect(last()).toMatchObject({ outcome: 'aborted', stoppedBy: 'map-left' });

    session().clearSession();
    const second = await heldThenAnotherMap([textTurn('never')], 'stop');
    second.runner.end();
    expect(last()).toMatchObject({ outcome: 'aborted', stoppedBy: 'map-left' });
  });

  it('[ASST-26] a held job is ended the moment its map is replaced, though the new map carries the same id', async () => {
    const leave: Array<() => void> = [];
    const map = { ...mapDeps('map-a'), onMapLeft: (listener: () => void) => { leave.push(listener); return () => { leave.splice(leave.indexOf(listener), 1); }; } };
    const adapter = createScriptedAdapter([textTurn('never')]);
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps: () => map }));
    runner.send('build a village');
    runner.stop();
    await flush();
    expect(deriveView(session().log).held).toEqual({ why: 'stopped' });
    expect(leave, 'the held job keeps a watch on its map').toHaveLength(1);

    for (const listener of [...leave]) listener();
    expect(last()).toMatchObject({ mapId: 'map-a', outcome: 'aborted', stoppedBy: 'map-left' });
    const requests = adapter.requests.length;
    runner.resume();
    await flush();
    expect(adapter.requests).toHaveLength(requests);
  });

  it('[ASST-12] the same map still open continues the held job, and a change of map leaves a running job to its own watch', async () => {
    const map = mapDeps('map-a');
    const adapter = createScriptedAdapter([textTurn('never'), textTurn('Carried on.')]);
    const runner = createRunner(makeCfg({ scripted: adapter, makeToolDeps: () => map }));
    runner.send('build a village');
    runner.mapChanged();
    expect(eventsOf(session().log).some((e) => e.kind === 'jobEnd'), 'the running job is not ended here').toBe(false);
    runner.stop();
    await flush();
    runner.mapChanged();
    expect(deriveView(session().log).held, 'its own map is still open').toEqual({ why: 'stopped' });

    runner.resume();
    await flush();
    expect(last()).toMatchObject({ mapId: 'map-a', outcome: 'done' });
  });
});

describe('a job with no loop behind it', () => {
  function orphan(): void {
    const { log } = useAgentSession.getState();
    append(log, { kind: 'order', text: 'build a fishing village', mapContext: 'Hexia' });
    append(log, { kind: 'checkpoint', undoIndex: 0, label: 'job' });
  }

  it('is held where it stands by Stop and continued from that hold', async () => {
    const runner = createRunner(makeCfg({
      scripted: createScriptedAdapter([textTurn('picked it up again')]),
    }));
    orphan();
    const log = useAgentSession.getState().log;
    expect(runner.active(), 'no loop holds it').toBe(false);

    runner.stop();
    expect(deriveView(log).phase).toBe('stopped');
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'paused' });

    runner.resume();
    await flush();
    expect(eventsOf(log).filter((e) => e.kind === 'order')).toHaveLength(1);
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
  });

  it('is held by Stop and ended by End', () => {
    const runner = createRunner(makeCfg({ scripted: createScriptedAdapter([textTurn('x')]) }));
    orphan();

    runner.end();
    expect(deriveView(useAgentSession.getState().log).phase, 'End takes no job that is not held').toBe('thinking');
    runner.stop();
    runner.end();

    const log = useAgentSession.getState().log;
    expect(eventsOf(log).at(-1)).toMatchObject({ kind: 'jobEnd', outcome: 'aborted' });
    expect(deriveView(log).phase).toBe('ended');
  });

  it('leaves an empty session alone', () => {
    const runner = createRunner(makeCfg({ scripted: createScriptedAdapter([textTurn('x')]) }));
    runner.stop();
    runner.resume();
    expect(eventsOf(useAgentSession.getState().log)).toHaveLength(0);
  });
});

describe('history erasure reaches provider requests', () => {
  it('excludes cleared records from the next job after a storage round trip', async () => {
    const adapter = createScriptedAdapter([textTurn('PRIVATE_REPLY?'), textTurn('Clean answer?')]);
    const runner = createRunner(makeCfg({ scripted: adapter }));
    runner.send('PRIVATE_ORDER');
    await flush();
    const order = eventsOf(useAgentSession.getState().log).find((e) => e.kind === 'order')!;
    useAgentSession.getState().clearRecord(order.seq);
    useAgentSession.getState().hydrate();
    runner.send('A new request');
    await flush();
    expect(adapter.requests).toHaveLength(2);
    expect(JSON.stringify(adapter.requests[1])).not.toContain('PRIVATE_');
    expect(JSON.stringify(adapter.requests[1])).toContain('A new request');
  });

  it('retires a pending write when history is cleared and requests a fresh decision when the job continues', async () => {
    const adapter = createScriptedAdapter([
      textTurn('PRIVATE_REPLY?'),
      toolTurn([{ callId: 'pending-write', name: 'paint_terrain', args: { cells: [{ x: 2, y: 2 }], terrain: 'grass' } }]),
      textTurn('I will inspect the map first. What next?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter, oversight: 'strict' }));
    runner.send('PRIVATE_ORDER');
    await flush();
    const old = useAgentSession.getState().log;
    const deleted = eventsOf(old).find((e) => e.kind === 'order')!;
    runner.send('Continue building');
    await flush();
    expect(deriveView(old).phase).toBe('gated');
    useAgentSession.getState().clearRecord(deleted.seq);
    await flush();
    const current = useAgentSession.getState().log;
    expect(deriveView(current).phase).toBe('stopped');
    expect(pendingGate(current)).toBeUndefined();
    runner.resume();
    await flush();
    expect(adapter.requests).toHaveLength(3);
    expect(JSON.stringify(adapter.requests[2])).not.toContain('PRIVATE_');
    expect(JSON.stringify(adapter.requests[2])).toContain('Inspect the current map');
    expect(eventsOf(current).filter((e) => e.kind === 'toolResult')).toEqual([
      expect.objectContaining({ callId: 'pending-write', isError: true, write: false }),
    ]);
    expect(runner.active()).toBe(false);
  });

  it('stops an active request, discards late output and continues with the erased history absent', async () => {
    const requests: unknown[] = [];
    let release: () => void = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const adapter: Adapter = {
      async *stream(req) {
        requests.push(req);
        if (requests.length === 1) yield { t: 'text', delta: 'PRIVATE_REPLY?' };
        else if (requests.length === 2) {
          yield { t: 'text', delta: 'STALE_PRIVATE_OUTPUT' };
          await waiting;
          yield { t: 'text', delta: 'LATE_PRIVATE_OUTPUT' };
        } else yield { t: 'text', delta: 'A clean continuation?' };
        yield { t: 'done', stop: 'stop' };
      },
      listModels: async () => [],
    };
    const runner = createRunner(makeCfg({ scripted: adapter }));
    runner.send('PRIVATE_ORDER');
    await flush();
    const old = useAgentSession.getState().log;
    const deleted = eventsOf(old).find((e) => e.kind === 'order')!;
    runner.send('Keep this current task');
    await flush();
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1])).toContain('PRIVATE_ORDER');

    useAgentSession.getState().clearRecord(deleted.seq);
    await flush();
    const current = useAgentSession.getState().log;
    expect(current).not.toBe(old);
    expect(deriveView(current).phase).toBe('stopped');
    expect(useAgentSession.getState().live).toBeNull();
    expect(runner.active()).toBe(false);
    runner.resume();
    await flush();
    expect(requests).toHaveLength(3);
    expect(JSON.stringify(requests[2])).not.toContain('PRIVATE_');
    expect(JSON.stringify(requests[2])).toContain('Keep this current task');
    release();
    await flush();
    expect(JSON.stringify(eventsOf(current))).not.toContain('PRIVATE_');
    expect(eventsOf(current)[eventsOf(current).length - 1]).toMatchObject({ kind: 'jobEnd', outcome: 'done' });
    expect(runner.active()).toBe(false);
  });

  describe('typed words and Continue under a standing error', () => {
    const count = (kind: string): number => eventsOf(useAgentSession.getState().log).filter((e) => e.kind === kind).length;
    const ARMED = { provider: 'claude', model: 'scripted-model', keyStamp: 1 };

    /** A job that ended on an error of `cls`, on the connection `ARMED`. */
    function stall(cls: 'network' | 'overflow' | 'auth' | 'model'): void {
      const log = useAgentSession.getState().log;
      append(log, { kind: 'order', text: 'Add a pond', mapContext: '' });
      append(log, { kind: 'incident', error: { cls, detail: 'no answer' }, on: ARMED });
      append(log, { kind: 'jobEnd', outcome: 'incident', undoIndex: 0 });
    }

    it('[ASST-86] words continue the same job after an error the connection does not repair', async () => {
      const adapter = createScriptedAdapter([textTurn('Done.')]);
      const runner = createRunner(makeCfg({ scripted: adapter, keyStanding: () => ({ connected: true, armed: ARMED }) }));
      stall('network');
      expect(deriveView(useAgentSession.getState().log).held).toEqual({ why: 'error' });

      runner.send('Add a well');
      await flush();
      expect(count('order'), 'no second order is filed').toBe(1);
      expect(count('resumed')).toBe(1);
      expect(JSON.stringify(adapter.requests[0])).toContain('Add a well');
      const view = deriveView(useAgentSession.getState().log);
      expect(view.jobs).toHaveLength(1);
      expect(view.jobs[0]).toMatchObject({ outcome: 'done' });
    });

    it.each(['auth', 'model'] as const)('[ASST-86] a %s error refuses words and Continue until the connection differs where it turns on it', async (cls) => {
      let armed = ARMED;
      const adapter = createScriptedAdapter([textTurn('Done.')]);
      const runner = createRunner(makeCfg({ scripted: adapter, keyStanding: () => ({ connected: true, armed }) }));
      stall(cls);

      runner.send('Add a well');
      runner.resume();
      await flush();
      expect(count('resumed'), 'the same connection would fail the same way').toBe(0);
      expect(adapter.requests).toHaveLength(0);

      armed = cls === 'auth' ? { ...ARMED, keyStamp: 2 } : { ...ARMED, model: 'another-model' };
      runner.resume();
      await flush();
      expect(count('resumed')).toBe(1);
      expect(count('order')).toBe(1);
      expect(deriveView(useAgentSession.getState().log).jobs).toEqual([expect.objectContaining({ outcome: 'done' })]);
    });

    it('[ASST-86] an error records the connection it failed on and never the key, and Continue retries the failed turn once it is fixed', async () => {
      let keyStamp = 1;
      const adapter = createScriptedAdapter([{ error: { cls: 'auth', detail: 'bad key' } }, textTurn('Done. Anything else?')]);
      const runner = createRunner(makeCfg({
        scripted: adapter, keyStamp: 1,
        keyStanding: () => ({ connected: true, armed: { ...ARMED, keyStamp } }),
      }));
      runner.send('Add a pond');
      await flush();

      const log = useAgentSession.getState().log;
      expect(eventsOf(log).find((e) => e.kind === 'incident')).toMatchObject({ error: { cls: 'auth' }, on: ARMED });
      expect(JSON.stringify(eventsOf(log))).not.toContain('test-key');
      expect(deriveView(log).held).toEqual({ why: 'error' });

      runner.resume();
      await flush();
      expect(adapter.requests, 'the refused key is not tried again').toHaveLength(1);

      keyStamp = 2;
      runner.resume();
      await flush();
      expect(adapter.requests).toHaveLength(2);
      expect(count('order')).toBe(1);
      expect(deriveView(log).jobs).toEqual([expect.objectContaining({ outcome: 'done' })]);
      expect(deriveView(log).phase).toBe('idle');
    });

    it('[ASST-86] an endpoint that refused the page is continued on the same address once that address answered a check', async () => {
      const refusal = { error: { cls: 'cors' as const, detail: 'The endpoint answered, but does not allow requests from web pages.', status: 0 } };
      const adapter = createScriptedAdapter([refusal, refusal, textTurn('Done. Anything else?')]);
      const cfg = makeCfg({ scripted: adapter, providerId: 'custom', customBaseUrl: 'https://gateway.example/v1', keyStamp: 1 });
      const on = { provider: 'custom', model: 'scripted-model', endpoint: 'https://gateway.example/v1', keyStamp: 1 };
      cfg.keyStanding = () => ({ connected: true, armed: { ...on, ...(cfg.endpointAnswered !== undefined ? { answered: cfg.endpointAnswered } : {}) } });
      const runner = createRunner(cfg);
      runner.send('Add a pond');
      await flush();
      const log = useAgentSession.getState().log;
      const incidents = () => eventsOf(log).filter((e) => e.kind === 'incident');
      expect(incidents()).toEqual([expect.objectContaining({ error: expect.objectContaining({ cls: 'cors' }), on })]);

      runner.resume();
      runner.send('Add a well');
      await flush();
      expect(adapter.requests, 'nothing says the server allows the page now').toHaveLength(1);

      cfg.endpointAnswered = 5;
      runner.resume();
      await flush();
      expect(adapter.requests, 'the failed turn is asked again').toHaveLength(2);
      expect(incidents()[1], 'the server refused the page again').toMatchObject({ on: { ...on, answered: 5 } });
      runner.resume();
      await flush();
      expect(adapter.requests, 'the answer the record already holds repairs nothing').toHaveLength(2);

      cfg.endpointAnswered = 6;
      runner.resume();
      await flush();
      expect(adapter.requests).toHaveLength(3);
      expect(count('order')).toBe(1);
      expect(deriveView(log).jobs).toEqual([expect.objectContaining({ outcome: 'done' })]);
    });

    it('[ASST-86] an error that ends its job is not continued, and words after it are a new order', async () => {
      const adapter = createScriptedAdapter([textTurn('Done.')]);
      const runner = createRunner(makeCfg({ scripted: adapter }));
      stall('overflow');
      expect(deriveView(useAgentSession.getState().log).held).toBeUndefined();

      runner.resume();
      await flush();
      expect(count('resumed')).toBe(0);

      runner.send('Add a well');
      await flush();
      expect(count('order')).toBe(2);
    });

    it('[ASST-05] nothing is taken and nothing continues while no key is held', async () => {
      const adapter = createScriptedAdapter([textTurn('Done.')]);
      const runner = createRunner(makeCfg({ scripted: adapter, keyStanding: () => ({ connected: false }) }));
      runner.send('Add a well');
      await flush();
      expect(count('order')).toBe(0);

      stall('network');
      runner.resume();
      runner.send('Add a well');
      await flush();
      expect(count('resumed')).toBe(0);
      expect(adapter.requests).toHaveLength(0);
    });
  });
});

/** Every earlier job stays in what a later order sends until its record is cleared. */
describe('exec/runner: what a later order sends of earlier jobs', () => {
  const wire = (request: { messages: unknown }): string => JSON.stringify(request.messages);

  it('[ASST-60] leaves a cleared job out of what a later order sends', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'get_map_stats', args: {} }]),
      textTurn('Built the harbour town FIRST_REPLY. Anything else?'),
      textTurn('Second order done. Anything else?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('build a harbour town FIRST_ORDER');
    await flush();
    const firstSeq = deriveView(useAgentSession.getState().log).jobs[0]!.orderSeq;
    useAgentSession.getState().clearRecords([firstSeq]);
    runner.send('plant an orchard');
    await flush();

    const request = adapter.requests.at(-1)!;
    expect(request.messages.map((m) => m.role)).toEqual(['user']);
    expect(wire(request)).not.toContain('FIRST_ORDER');
    expect(wire(request)).not.toContain('FIRST_REPLY');
  });

  it('[ASST-60] sends a later order with an earlier job\'s words, replies, steps and results', async () => {
    const adapter = createScriptedAdapter([
      toolTurn([{ callId: 'c1', name: 'get_map_stats', args: {} }]),
      textTurn('Measured. Anything else?'),
      textTurn('Second order done. Anything else?'),
    ]);
    const runner = createRunner(makeCfg({ scripted: adapter }));

    runner.send('measure the map FIRST_ORDER');
    await flush();
    runner.send('plant an orchard');
    await flush();

    const request = adapter.requests.at(-1)!;
    expect(request.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']);
    expect(wire(request)).toContain('FIRST_ORDER');
  });
});
