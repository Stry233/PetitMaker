/** A picture given with an order: what the model is sent of it, when, and what the page keeps. */
import { describe, expect, it } from 'vitest';
import { stubFacts } from '../../_support/tool-facts';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import type { AdapterRequest } from '../../../agent/core/adapter';
import { classify } from '../../../agent/core/errors';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { submitComposer } from '../../../agent/core/loop/input/composer-routing';
import { runJob, type LoopDeps } from '../../../agent/core/loop/loop';
import { deriveView } from '../../../agent/core/view/project-view';
import { deserializeLog, serializeLog } from '../../../agent/session/log-codec';

const GIVEN = 'data:image/jpeg;base64,GIVEN';
const LOOK = 'data:image/png;base64,LOOK';
const tooLarge: ScriptedTurn = { error: classify({ status: 413, message: '413 Request Entity Too Large' }) };
const close: ScriptedTurn = { events: [{ t: 'text', delta: 'Done.' }, { t: 'done', stop: 'stop' }] };

/** A log whose order was given one picture the user chose. */
function ordered(): SessionLog {
  const log = createLog(() => 1);
  submitComposer(log, 'idle', 'build a pond like this one', { pictures: [{ from: 'file', image: GIVEN }] });
  return log;
}

/** The pictures of an order given several: two the user chose around one of their own view. */
const SEVERAL = [{ from: 'file', image: `${GIVEN}1` }, { from: 'view', image: `${GIVEN}2` }, { from: 'file', image: `${GIVEN}3` }] as const;
const REGION = { x1: 2, y1: 3, x2: 13, y2: 10, count: 90 };

/** A log whose order was given `SEVERAL` and a marked region. */
function orderedSeveral(): SessionLog {
  const log = createLog(() => 1);
  submitComposer(log, 'idle', 'build a pond like these', { pictures: SEVERAL, region: REGION });
  return log;
}

/** `looks` looks at the map, each a picture in the job's record. */
function look(log: SessionLog, looks: number): void {
  for (let i = 0; i < looks; i++) {
    const turn = append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId: `v${i}`, name: 'view_map', input: {}, argsDone: true }], stop: 'tool-calls' });
    append(log, { kind: 'toolResult', callId: `v${i}`, name: 'view_map', content: `look ${i}`, isError: false, image: `${LOOK}${i}`, write: false, turnSeq: turn.seq });
  }
}

/** The pictures the user's messages carry in a request, and the ones its looks carry. */
const given = (req: AdapterRequest): string[] => req.messages.flatMap((m) => (m.role === 'user' ? m.images ?? [] : []));
const looked = (req: AdapterRequest): string[] => req.messages.flatMap((m) => (m.role === 'tool' ? m.results.flatMap((r) => (r.image !== undefined ? [r.image] : [])) : []));
/** What the request's order messages say, in order. */
const orders = (req: AdapterRequest): string[] => req.messages.flatMap((m) => (m.role === 'user' && m.text.includes('<map_context>') ? [m.text] : []));

async function run(log: SessionLog, turns: ScriptedTurn[], over: Partial<LoopDeps> = {}) {
  const adapter = createScriptedAdapter(turns);
  const outcome = await runJob(log, {
    adapter, model: 'scripted-model', system: 'system prompt', tools: [],
    executor: { async execute() { return { content: 'ok', isError: false }; }, facts: stubFacts(), describe: (c) => c.name },
    oversight: 'yolo', sameModel: true, signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
    ...over,
  });
  return { outcome, requests: adapter.requests };
}

describe('a picture given with an order', () => {
  it('[ASST-128] goes to the model with the order and stands under it in the record', async () => {
    const log = ordered();
    const { outcome, requests } = await run(log, [close]);

    expect(outcome).toBe('done');
    expect(given(requests[0]!)).toEqual([GIVEN]);
    expect(orders(requests[0]!)[0]).toContain('comes with this message');
    expect(deriveView(log).jobs[0]!.pictures).toEqual([{ from: 'file', src: GIVEN }]);
  });

  it('[ASST-128] goes with an order alone, never with a note to a job in hand', () => {
    const log = ordered();
    submitComposer(log, 'thinking', 'make it rounder', { pictures: [{ from: 'view', image: GIVEN }] });
    const held = eventsOf(log).map((e) => [e.kind, 'pictures' in e ? e.pictures : undefined]);
    expect(held).toEqual([['order', [{ from: 'file', image: GIVEN }]], ['steer', undefined]]);
  });

  it('[ASST-128] stays with its job while the job\'s older looks leave the request', async () => {
    const log = ordered();
    look(log, 13);
    const { requests } = await run(log, [close]);

    expect(given(requests[0]!)).toEqual([GIVEN]);
    expect(looked(requests[0]!)).toHaveLength(9);
  });

  it('[ASST-131] is not sent again with a later order, which reads that one was given', async () => {
    const log = ordered();
    await run(log, [close]);
    submitComposer(log, 'idle', 'now add a bridge');
    const { requests } = await run(log, [close]);

    expect(given(requests[0]!)).toEqual([]);
    const [earlier, latest] = orders(requests[0]!);
    expect(earlier).toContain('Omitted');
    expect(latest).not.toContain('picture');
  });

  it('[ASST-129] is kept from a model that takes no pictures, which reads that none was sent', async () => {
    const log = ordered();
    const checked: string[][] = [];
    const { requests } = await run(log, [close], {
      readsPictures: false, screen: async () => null, screenPictures: async (images) => { checked.push([...images]); return null; },
    });

    expect(given(requests[0]!)).toEqual([]);
    expect(orders(requests[0]!)[0]).toContain('takes no pictures');
    expect(checked).toEqual([]);
  });
});

describe('several pictures given with an order', () => {
  it('[ASST-128] go to the model in the order given, with the region the order was marked in', async () => {
    const log = orderedSeveral();
    const { outcome, requests } = await run(log, [close]);

    expect(outcome).toBe('done');
    expect(given(requests[0]!)).toEqual(SEVERAL.map((picture) => picture.image));
    expect(orders(requests[0]!)[0]).toContain('2 pictures and a picture of the map as their own view showed it then');
    expect(orders(requests[0]!)[0]).toContain('They come with this message');
    const order = eventsOf(log).find((e) => e.kind === 'order');
    expect(order?.kind === 'order' ? [order.region, order.pictures] : []).toEqual([REGION, SEVERAL]);
    const job = deriveView(log).jobs[0]!;
    expect([job.pictures?.map((picture) => picture.src), job.picturesGiven]).toEqual([SEVERAL.map((picture) => picture.image), 3]);
  });

  it('[ASST-130] are checked together, and one the check blocks keeps the order and every picture unsent', async () => {
    const log = orderedSeveral();
    const read: (readonly string[])[] = [];
    const { outcome, requests } = await run(log, [close], {
      screen: async () => null, screenPictures: async (images) => { read.push(images); return 'One of the pictures did not pass.'; },
    });

    expect(outcome).toBe('done');
    expect(requests).toHaveLength(0);
    expect(read).toEqual([SEVERAL.map((picture) => picture.image)]);
    expect(deriveView(log).jobs[0]!.pictures).toBeUndefined();
  });

  it('[ASST-131] stop together when a request is refused for its size, and the retried request says it carries none', async () => {
    const log = orderedSeveral();
    look(log, 2);
    const { outcome, requests } = await run(log, [tooLarge, close]);

    expect(outcome).toBe('done');
    expect(requests.map((req) => [given(req), looked(req)])).toEqual([
      [SEVERAL.map((picture) => picture.image), [`${LOOK}0`, `${LOOK}1`]],
      [[], [`${LOOK}1`]],
    ]);
    expect(orders(requests[1]!)[0]).toContain('None is sent with this request');
    expect(orders(requests[1]!)[0]).not.toContain('come with this message');
    const job = deriveView(log).jobs[0]!;
    expect([job.pictures?.length, job.picturesUnsent, job.picturesGiven]).toEqual([3, 'size', 3]);
  });

  it('[ASST-132] are counted by a stored record that keeps none of them', () => {
    const log = orderedSeveral();
    append(log, { kind: 'systemNote', note: 'picture-shed', text: 'not sent' });
    append(log, { kind: 'paused' });
    const view = deriveView(deserializeLog(serializeLog(log), () => 2)!);
    const job = view.jobs.at(-1) ?? view.current;
    expect([job?.pictures, job?.picturesUnsent, job?.picturesGiven]).toEqual([undefined, 'size', 3]);
  });
});

describe('the check of a picture before it is sent', () => {
  it('[ASST-130] ends the order on the app\'s own reply with nothing sent, and the picture leaves the record', async () => {
    const log = ordered();
    const { outcome, requests } = await run(log, [close], { screen: async () => null, screenPictures: async () => 'The picture did not pass.' });

    expect(outcome).toBe('done');
    expect(requests).toHaveLength(0);
    const job = deriveView(log).jobs[0]!;
    expect(job.summary).toBe('The picture did not pass.');
    expect(job.pictures).toBeUndefined();
  });

  it('[ASST-130] sends the picture the check passes, and asks once however often the job is continued', async () => {
    const log = ordered();
    const checked: string[][] = [];
    const { requests } = await run(log, [close], { screen: async () => null, screenPictures: async (images) => { checked.push([...images]); return null; } });

    expect(checked).toEqual([[GIVEN]]);
    expect(given(requests[0]!)).toEqual([GIVEN]);

    append(log, { kind: 'resumed' });
    const again = await run(log, [close], { screen: async () => null, screenPictures: async (images) => { checked.push([...images]); return null; } });
    expect(checked).toEqual([[GIVEN]]);
    expect(given(again.requests[0]!)).toEqual([GIVEN]);
  });

  /** A job that began on a model that takes no pictures, with one turn behind it, held on an error. */
  async function begunWithoutPictures(log: SessionLog, checked: string[][]): Promise<void> {
    const looks: ScriptedTurn = {
      events: [{ t: 'text', delta: 'Looking.' }, { t: 'tool-start', callId: 'a', name: 'view_map' }, { t: 'tool-args', callId: 'a', delta: '{}' }, { t: 'done', stop: 'tool-calls' }],
    };
    const refused: ScriptedTurn = { error: classify({ status: 401, message: '401 Unauthorized' }) };
    const screenPictures = async (images: readonly string[]): Promise<null> => { checked.push([...images]); return null; };
    await run(log, [looks, refused], { readsPictures: false, screen: async () => null, screenPictures });
    append(log, { kind: 'resumed' });
  }

  it('[ASST-130] checks the picture when a job begun on a model that takes none is continued on one that does', async () => {
    const log = ordered();
    const checked: string[][] = [];
    await begunWithoutPictures(log, checked);
    expect(checked).toEqual([]);
    const { requests } = await run(log, [close], { screen: async () => null, screenPictures: async (images) => { checked.push([...images]); return null; } });

    expect(checked).toEqual([[GIVEN]]);
    expect(given(requests[0]!)).toEqual([GIVEN]);
  });

  it('[ASST-130] keeps a picture blocked at a continuation from the model, which reads so, and from the record', async () => {
    const log = ordered();
    await begunWithoutPictures(log, []);
    const { outcome, requests } = await run(log, [close], { screen: async () => null, screenPictures: async () => 'The picture did not pass.' });

    expect(outcome).toBe('done');
    expect(given(requests[0]!)).toEqual([]);
    expect(orders(requests[0]!)[0]).toContain('did not pass it');
    const job = deriveView(log).jobs[0]!;
    expect([job.pictures, job.picturesUnsent]).toEqual([undefined, 'check']);
  });

  it('[ASST-130] is not asked of an order whose words were refused', async () => {
    const log = ordered();
    let asked = 0;
    await run(log, [close], { screen: async () => 'The words did not pass.', screenPictures: async () => { asked++; return null; } });
    expect(asked).toBe(0);
  });
});

describe('a picture given with an order, after a reload', () => {
  it('[ASST-132] is not stored: the order shows without it, and a continued job reads that it is gone', async () => {
    const log = ordered();
    look(log, 1);
    append(log, { kind: 'paused' });
    const stored = serializeLog(log);
    expect(stored).not.toContain('GIVEN');

    const back = deserializeLog(stored, () => 2)!;
    expect(deriveView(back).jobs.at(-1)?.pictures ?? deriveView(back).current?.pictures).toBeUndefined();
    append(back, { kind: 'resumed' });
    const { requests } = await run(back, [close]);

    expect(given(requests[0]!)).toEqual([]);
    expect(orders(requests[0]!)[0]).toContain('none is available now');
  });

  it('[ASST-132] takes no picture in from a stored log that names one: it is neither shown nor sent', async () => {
    const log = ordered();
    look(log, 1);
    append(log, { kind: 'paused' });
    const planted = serializeLog(log).replace('"pictures":[{"from":"file"}]', '"pictures":[{"from":"file","image":"https://example.invalid/planted.png"}]');
    expect(planted).toContain('planted');

    const back = deserializeLog(planted, () => 2)!;
    expect(deriveView(back).jobs.at(-1)?.pictures ?? deriveView(back).current?.pictures).toBeUndefined();
    append(back, { kind: 'resumed' });
    const { requests } = await run(back, [close]);
    expect(given(requests[0]!)).toEqual([]);
  });
});

describe('a picture that stops being sent', () => {
  it('[ASST-131] is said to the model and the record when a request is refused for its size', async () => {
    const log = ordered();
    const { outcome, requests } = await run(log, [tooLarge, close]);

    expect(outcome).toBe('done');
    expect(requests.map(given)).toEqual([[GIVEN], []]);
    expect(orders(requests[0]!)[0]).toContain('comes with this message');
    expect(orders(requests[1]!)[0]).toContain('None is sent with this request');
    expect(orders(requests[1]!)[0]).not.toContain('comes with this message');
    const job = deriveView(log).jobs[0]!;
    expect([job.pictures, job.picturesUnsent]).toEqual([[{ from: 'file', src: GIVEN }], 'size']);

  });

  it('[ASST-131] is said to a job continued after the refusal, which is sent none', async () => {
    const log = ordered();
    look(log, 2);
    await run(log, [tooLarge, tooLarge]);
    append(log, { kind: 'resumed' });
    const { requests } = await run(log, [close]);

    expect(given(requests[0]!)).toEqual([]);
    expect(orders(requests[0]!)[0]).toContain('none is sent any more');
    expect(orders(requests[0]!)[0]).not.toContain('comes with this message');
  });

  it('[ASST-128] stays with its job through a summary of its earlier part, whose own request says it carries none', async () => {
    const log = ordered();
    for (let i = 0; i < 12; i++) {
      const turn = append(log, { kind: 'assistant', parts: [{ kind: 'tool', callId: `r${i}`, name: 'read_region', input: {}, argsDone: true }], stop: 'tool-calls' });
      append(log, { kind: 'toolResult', callId: `r${i}`, name: 'read_region', content: `${'x'.repeat(12_000)} ${i}`, isError: false, write: false, turnSeq: turn.seq });
    }
    const summary: ScriptedTurn = { events: [{ t: 'text', delta: 'The job so far.' }, { t: 'done', stop: 'stop' }] };
    const { requests } = await run(log, [summary, close], { contextWindow: 30_000 });

    expect(eventsOf(log).some((e) => e.kind === 'compaction')).toBe(true);
    const [asked, next] = [requests[0]!, requests[requests.length - 1]!];
    expect(given(asked)).toEqual([]);
    expect(asked.messages.some((m) => m.role === 'user' && m.text.includes('comes with this message'))).toBe(false);
    expect(given(next)).toEqual([GIVEN]);
    expect(next.messages.some((m) => m.role === 'user' && m.images !== undefined && m.text.includes('comes with this message'))).toBe(true);
  });
});

describe('a request refused for its size', () => {
  it('[ASST-90] counts the picture given with the order among the pictures it sheds', async () => {
    const log = ordered();
    look(log, 2);
    const first = await run(log, [tooLarge, tooLarge]);

    expect(first.outcome).toBe('incident');
    expect(first.requests.map((req) => [given(req), looked(req)])).toEqual([
      [[GIVEN], [`${LOOK}0`, `${LOOK}1`]],
      [[], [`${LOOK}1`]],
    ]);
    append(log, { kind: 'resumed' });
    const second = await run(log, [close]);
    expect([given(second.requests[0]!), looked(second.requests[0]!)]).toEqual([[], []]);
  });
});
