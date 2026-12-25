/**
 * The page's own link to the local program: what it asks of the user's machine and when, how a code
 * that does not connect is told apart, how a connection ends, and that a call sent over the protocol
 * lands on the open map as a job. The other end is the program's live session in process, answering
 * the page's requests as a browser would carry them from an admitted origin.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { deriveView } from '../../../agent/core/view/project-view';
import { lendSeat, outsideLink } from '../../../agent/exec/live-link';
import { LIVE_PATHS, LIVE_WIRE, PAGE_AWAY_MS, pairingCode, readPairingCode, secretFrom } from '../../../agent/exec/live-wire';
import { createRunner } from '../../../agent/exec/runner';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { pageOffer } from '../../../agent/exec/tool-host';
import { takeBackJob } from '../../../agent/panel/verbs';
import { useAgentSession } from '../../../agent/session/session-store';
import { createDefaultRegistry } from '../../../rules';
import { useEditorStore } from '../../../state/store';
import { PROGRAM_PORT, liveProgram, scriptedPage, type LiveSession } from '../../_support/agent/live-program';
import { makeTemplate } from '../../_support/map-state';
import { spec } from '../../_support/spec';
import { tabWorld } from '../../_support/tab-world';
import { mountShellCommands } from '../../../editor/commands/run';
import { editorPort } from '../../../editor/live/context';
import { newMap } from '../../../editor/operations';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { downloadJSON } from '../../../io/export/download';
import { exportJson, initialSections, mapHasNotes, sectionAvailability } from '../../../editor/export/json-export';
import { pictureRange } from '../../../editor/export/picture/picture-range';
import { inspectImportFile } from '../../../io/import/file';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { wholeMapLabels } from '../../../io/export/run/excel-map';
import { buildShareCode } from '../../../io/share';
import { decodePng, encodePng } from '../../_support/png-raster';
import { exportable } from '../../_support/exportable';

const words = vi.hoisted(() => ({ refused: '' }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async (parts: { field: 'title' | 'description'; text: string }[]) => (
    words.refused && parts.some((part) => part.text === words.refused) ? { allowed: false, reason: 'content', fields: parts.map((part) => part.field) } : { allowed: true }
  ),
}));
vi.mock('../../../io/export/download', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../io/export/download')>(), downloadJSON: vi.fn(),
}));

/** The share picture's composition, which needs a canvas: here the code band alone of the map it was asked for, so
 *  what Import map reads back is the map the export drew. */
const pictures = vi.hoisted(() => ({ drawn: 0 }));
vi.mock('../../../io/export/run/run-image-export', () => ({
  runImageExport: async (_host: unknown, request: { state: Parameters<typeof exportable>[0] }) => {
    pictures.drawn += 1;
    const code = await buildShareCode(exportable(request.state), null, { appVersion: 'test', saveVersion: 2 }, 1600);
    const bytes = await encodePng({ width: code!.width, height: code!.height, data: code!.rgba });
    return { status: 'done', blob: new Blob([new Uint8Array(bytes)], { type: 'image/png' }), carriesCode: true, codeTooSmall: false, codeNotice: null };
  },
}));
vi.mock('../../../io/import/raster', () => ({
  readRasterImage: async (file: Blob) => {
    const img = await decodePng(new Uint8Array(await file.arrayBuffer()));
    return { pixels: img.data, width: img.width, height: img.height };
  },
}));

const TREE = 'tree-ginkgo';
const DEV_ORIGIN = 'http://localhost:5173';
const editor = () => useEditorStore.getState();
const trees = () => [...editor().gridState!.objects.values()].filter((o) => o.catalogId === TREE).length;
const settle = async (ms = 200): Promise<void> => { for (let at = 0; at < ms; at += 5) await vi.advanceTimersByTimeAsync(5); };
const program = () => liveProgram({ dev: true, offer: pageOffer() });

/** A turn of the machine's event loop, kept from before the test's clock stands in for the timers. */
const machineTurn = setImmediate;

/** Begins a connection with `code` and waits for the outcome of the pairing: the page's proof is signed off the
 *  thread and arrives on a later turn of the machine's event loop, however many a busy machine takes, and the
 *  test's clock counts none of them. */
async function begin(code: string): Promise<void> {
  outsideLink.begin(code);
  while (outsideLink.get().phase === 'connecting') await new Promise<void>((turn) => { machineTurn(turn); });
  await settle();
}

/** The requests the page made, by path, in order, and the listeners it put on the window. */
let requests: string[] = [];
let listeners = new Map<string, () => void>();

/** What a test changes of one exchange on the wire: the body the program is sent, or the answer the page is given. */
interface Bend {
  body?(path: string, body: Record<string, unknown>): Record<string, unknown>;
  answer?(path: string, answered: { status: number; body: string }): { status: number; body: string } | undefined;
}

/** The page's fetch, answered by `session` in process as the browser would carry it from the dev origin. */
function wire(session: LiveSession, bend: Bend = {}): void {
  vi.stubGlobal('addEventListener', (type: string, listener: () => void) => { listeners.set(type, listener); });
  vi.stubGlobal('removeEventListener', (type: string) => { listeners.delete(type); });
  vi.stubGlobal('fetch', async (url: string, init: { body: string; signal?: AbortSignal }) => {
    const at = new URL(url);
    requests.push(at.pathname);
    const gone = new Promise<void>((resolve) => { init.signal?.addEventListener('abort', () => resolve()); });
    const body = bend.body ? JSON.stringify(bend.body(at.pathname, JSON.parse(init.body) as Record<string, unknown>)) : init.body;
    const answered = await Promise.race([
      session.answer({ method: 'POST', path: at.pathname, origin: DEV_ORIGIN, host: at.host, body, gone }),
      gone.then(() => { throw new DOMException('aborted', 'AbortError'); }),
    ]);
    if (answered.headers['Access-Control-Allow-Origin'] === undefined) throw new TypeError('Failed to fetch');
    const given = bend.answer?.(at.pathname, answered) ?? answered;
    return new Response(given.body || null, { status: given.status });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  listeners = new Map();
  useAgentSession.getState().clearSession();
  editor().initMap(makeTemplate(20, 20), createDefaultRegistry());
  editor().setRegion([], 'agent');
  const runner = createRunner({
    providerId: 'claude', apiKey: '', model: 'unused', oversight: 'yolo',
    makeToolDeps: () => makeToolDeps({ vision: false, session: agentSessionPort }),
    // As the page wires a caller outside the app (`runner-host.ts`): the map's pictures whatever the armed model reads.
    makeOutsideDeps: (caller) => makeToolDeps({ vision: true, session: agentSessionPort, outside: caller }),
    registry: createDefaultRegistry(), session: agentSessionPort,
  });
  lendSeat((name) => runner.outside(name));
});
afterEach(() => {
  outsideLink.end(); outsideLink.end(); lendSeat(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the page\'s link to the local program', () => {
  spec('ASST-114', 'asks nothing of the user\'s machine until a code is given, and nothing for text that is no code', async () => {
    const { session } = await program();
    wire(session);
    expect(outsideLink.get()).toEqual({ phase: 'off' });
    outsideLink.awaitCode();
    expect(outsideLink.get()).toEqual({ phase: 'waiting' });
    expect(outsideLink.whole('1234')).toBe(false);
    await begin('not a code');
    expect(outsideLink.get()).toEqual({ phase: 'failed', why: 'wrong-code' });
    expect(requests).toEqual([]);
    outsideLink.end();
    expect(outsideLink.get()).toEqual({ phase: 'off' });
  });

  spec('ASST-111', 'reads a code only where its port is one a program listens on without privilege', async () => {
    const { session, secret } = await program();
    wire(session);
    for (const port of [1, 22, 80, 443, 1023]) {
      const code = pairingCode(port, secret);
      expect(readPairingCode(code), String(port)).toBeUndefined();
      expect(outsideLink.whole(code), String(port)).toBe(false);
      await begin(code);
      expect(outsideLink.get(), String(port)).toEqual({ phase: 'failed', why: 'wrong-code' });
      outsideLink.end();
    }
    expect(readPairingCode(pairingCode(1024, secret))).toEqual({ port: 1024, secret });
    expect(requests, 'no request went to any such port').toEqual([]);
  });

  spec('ASST-111', 'says why a code did not connect: no program there, or a program that does not hold the code', async () => {
    const { session } = await program();
    wire(session);
    await begin(pairingCode(PROGRAM_PORT, secretFrom(Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9]))));
    expect(outsideLink.get()).toEqual({ phase: 'failed', why: 'wrong-code' });
    expect(requests, 'the page said nothing more to a program that could not prove the code').toEqual([LIVE_PATHS.pair]);
    expect(session.handle.current()).toBeUndefined();
    outsideLink.end();

    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    await begin(session.code());
    expect(outsideLink.get()).toEqual({ phase: 'failed', why: 'absent' });
  });

  spec('ASST-117', 'tells a program of another version, and a browser that refused the request, each by its own reason', async () => {
    const { session } = await program();
    // A page that speaks another version of the wire is told so by the program, before any proof.
    wire(session, { body: (path, body) => (path === LIVE_PATHS.pair ? { ...body, wire: LIVE_WIRE + 1 } : body) });
    await begin(session.code());
    expect(outsideLink.get()).toEqual({ phase: 'failed', why: 'mismatch' });
    expect(requests).toEqual([LIVE_PATHS.pair]);
    outsideLink.end();

    // The request fails, and the browser says this site may not reach the user's machine.
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('navigator', { permissions: { query: async ({ name }: { name: string }) => {
      if (name !== 'loopback-network') throw new TypeError('no such permission');
      return { state: 'denied' };
    } } });
    await begin(session.code());
    expect(outsideLink.get()).toEqual({ phase: 'failed', why: 'blocked' });
  });

  spec('ASST-111', 'fails the attempt, and does not stay connecting, where the browser cannot sign the proof', async () => {
    const { session } = await program();
    wire(session);
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(7) });
    await begin(session.code());
    expect(outsideLink.get()).toEqual({ phase: 'failed', why: 'absent' });
    expect(session.handle.current()).toBeUndefined();
  });

  spec('ASST-108', 'lands a call sent over the protocol on the open map as a job, which the user takes back', async () => {
    const { session, called, listed } = await program();
    wire(session);
    // The agent host reads the list once, before the user has connected a tab.
    const once = await listed();
    expect(once).toContain('place_object');
    expect(outsideLink.whole(session.code())).toBe(true);
    await begin(session.code());
    expect(outsideLink.get()).toEqual({ phase: 'connected', agent: 'Test Host' });

    // It calls a tool by the name it read then, with no second reading.
    const placing = called('place_object', { catalogId: TREE, x: 3, y: 5 });
    await settle();
    expect(await placing).toMatchObject({ isError: false });
    expect(trees()).toBe(1);
    const names = listed();
    await settle();
    expect(await names, 'the connected page\'s own list is the list the program gave before it').toEqual(once);
    const view = deriveView(useAgentSession.getState().log);
    expect(view.current, 'the work is a job of the agent host that named itself').toMatchObject({ outside: 'Test Host' });

    outsideLink.end();
    await settle();
    expect(outsideLink.get(), 'the user\'s own ending leaves nothing to say').toEqual({ phase: 'off' });
    expect(session.handle.current(), 'the program is told').toBeUndefined();
    const job = deriveView(useAgentSession.getState().log).jobs.at(-1)!;
    expect(job, 'the job ends as stopped, its edit kept').toMatchObject({ outcome: 'aborted' });
    expect(trees()).toBe(1);
    expect(takeBackJob(job)).toBe(true);
    expect(trees()).toBe(0);
  });

  spec('ASST-113', 'ends the page\'s connection when the program goes, and stops the job', async () => {
    const { session, called } = await program();
    wire(session);
    await begin(session.code());
    const placing = called('place_object', { catalogId: TREE, x: 3, y: 5 });
    await settle();
    await placing;
    session.close();
    await settle();
    expect(outsideLink.get()).toEqual({ phase: 'ended', why: 'gone' });
    await settle();
    expect(deriveView(useAgentSession.getState().log).jobs.at(-1)).toMatchObject({ outcome: 'aborted' });
  });

  spec('ASST-111', 'is told so when another page pairs with the program and takes the connection', async () => {
    const { session, secret } = await program();
    wire(session);
    await begin(session.code());
    expect(outsideLink.get()).toMatchObject({ phase: 'connected' });
    const second = await scriptedPage(session, secret, DEV_ORIGIN);
    expect(second.opened.status).toBe(200);
    await settle();
    expect(outsideLink.get()).toEqual({ phase: 'ended', why: 'replaced' });
  });

  spec('ASST-113', 'tells the program when the page is leaving, so the calls it holds are answered at once', async () => {
    const { session, called } = await program();
    wire(session);
    await begin(session.code());
    expect([...listeners.keys()], 'the page listens for its own leaving while connected').toEqual(['pagehide']);
    // A call the user is not there to answer: the page goes with it in hand.
    const placing = called('place_object', { catalogId: TREE, x: 3, y: 5 });
    listeners.get('pagehide')!();
    await settle();
    expect(requests).toContain(LIVE_PATHS.end);
    expect(session.handle.current(), 'the program holds no connection to a page that left').toBeUndefined();
    expect((await placing).isError === true || trees() === 1, 'the call was answered, one way or the other').toBe(true);
  });

  spec('ASST-113', 'answers an ask it cannot read as failed and passes it, where it would else come back with every poll', async () => {
    const { session, called } = await program();
    // The program's call reaches the page as an operation this page does not know.
    wire(session, { answer: (path, answered) => (path === LIVE_PATHS.poll ? { ...answered, body: answered.body.replace('"op":"call"', '"op":"dance"') } : undefined) });
    await begin(session.code());
    const before = requests.length;
    const asked = called('place_object', { catalogId: TREE, x: 3, y: 5 });
    await settle();
    expect(await asked).toMatchObject({ isError: true, text: expect.stringContaining('could not read this request') as string });
    expect(trees()).toBe(0);
    expect(requests.slice(before).filter((path) => path === LIVE_PATHS.answer)).toHaveLength(1);
    expect(outsideLink.get(), 'the connection stands').toMatchObject({ phase: 'connected' });
  });

  spec('ASST-113', 'waits before it asks again where an answer is no poll\'s reply, and reads a program that stays so as gone', async () => {
    const { session } = await program();
    let garbled = false;
    wire(session, { answer: (path, answered) => (garbled && path === LIVE_PATHS.poll ? { status: 200, body: '{"unexpected":true}' } : (void answered, undefined)) });
    await begin(session.code());
    garbled = true;
    // The poll in hand is released by a call, and every answer from then on is not a poll's reply.
    void session.host().tools();
    const before = requests.length;
    await settle(5_000);
    const polls = requests.slice(before).filter((path) => path === LIVE_PATHS.poll).length;
    expect(polls, 'about one a second, not one after another without end').toBeLessThanOrEqual(8);
    expect(outsideLink.get()).toMatchObject({ phase: 'connected' });
    await settle(PAGE_AWAY_MS);
    expect(outsideLink.get()).toEqual({ phase: 'ended', why: 'gone' });
  });

  spec('ASST-138', 'hands the open map out behind the export notice and stores a map file as a new map beside it, keeping neither file in the job\'s record', async () => {
    const backend = memoryMapBackend();
    __setLiveMaps(createMapLibrary(backend), tabWorld().open().ports);
    let accept = false;
    let asked = 0;
    const unmount = mountShellCommands({ toggleMenu: () => {}, exportNotice: async () => { asked += 1; return accept; } });
    // A planet the import knows, so the file the export writes opens again.
    newMap(editorPort, 'hexia');
    try {
      const { session, called } = await program();
      wire(session);
      await begin(session.code());
      accept = true;
      const exporting = called('export_map');
      await settle();
      const exported = await exporting;
      expect(exported).toMatchObject({ isError: false });
      expect(asked, 'the notice was shown').toBe(1);
      expect((JSON.parse(exported.text) as { templateId: string }).templateId, 'the map file holds the open map').toBe('hexia');

      const before = editor().gridState;
      const importing = called('import_map', { text: exported.text });
      await settle();
      const stored = await importing;
      expect(stored).toMatchObject({ isError: false });
      const id = /map (\S+) in the browser/.exec(stored.text)?.[1];
      expect(id).toBeDefined();
      expect(editor().gridState, 'the open map stays on screen').toBe(before);
      const entries = await createMapLibrary(backend).list();
      expect(entries.map((entry) => entry.id)).toContain(id);

      const refused = called('import_map', { text: '{"not":"a map"}' });
      await settle();
      expect(await refused).toMatchObject({ isError: true });

      accept = false;
      const declined = called('export_blueprints', { folder: 'none' });
      await settle();
      expect(await declined).toMatchObject({ isError: true });

      const record = JSON.stringify(useAgentSession.getState().log);
      expect(record.includes(exported.text), 'the file crossed beside the calls').toBe(false);
      expect(record).toContain('files.import_map');
    } finally {
      unmount();
      __setLiveMaps();
    }
  });

  spec('ASST-138', 'hands out the same map file, title and description included, that the player\'s own Export writes, once the text check passed them', async () => {
    const unmount = mountShellCommands({ toggleMenu: () => {}, exportNotice: async () => true });
    newMap(editorPort, 'hexia');
    editor().setMapNotes({ title: 'Harbour', description: 'A quiet bay by the hills' });
    try {
      const { session, called } = await program();
      wire(session);
      await begin(session.code());
      const exporting = called('export_map');
      await settle();
      const exported = await exporting;
      expect(exported).toMatchObject({ isError: false });
      expect((JSON.parse(exported.text) as { notes?: object }).notes).toEqual({ title: 'Harbour', description: 'A quiet bay by the hills' });

      const state = editor().gridState!;
      vi.mocked(downloadJSON).mockClear();
      const outcome = await exportJson({ sections: initialSections(sectionAvailability(state), mapHasNotes(state)), notes: { ...state.notes } }, {
        signal: new AbortController().signal, checkMap: async () => ({ status: 'clear' as const }), cancelMapCheck: () => {},
        checkText: async () => ({ allowed: true }), confirmNotice: async () => true, begin: async () => {},
      });
      expect(outcome).toEqual({ status: 'done' });
      // The two were written at different moments, so their times and the checksum over them differ.
      const timeless = (text: string) => text.replace(/"(savedAt|exportedAt|integrity)":"[^"]*"/g, '"$1":""');
      expect(timeless(exported.text), 'the file equals the one menu Export writes').toBe(timeless(vi.mocked(downloadJSON).mock.calls[0]![0]));

      words.refused = 'Refused words';
      editor().setMapNotes({ title: 'Refused words' });
      const held = called('export_map');
      await settle();
      const answer = await held;
      expect(answer).toMatchObject({ isError: true });
      expect(answer.text).toContain('text check');
    } finally {
      words.refused = '';
      unmount();
    }
  });

  spec('ASST-139', 'hands out a range of load regions as the map a Share Image of that range carries, and refuses labels that name none before asking anything', async () => {
    let asked = 0;
    const unmount = mountShellCommands({ toggleMenu: () => {}, exportNotice: async () => { asked += 1; return true; } });
    newMap(editorPort, 'hexia');
    try {
      const { session, called } = await program();
      wire(session);
      await begin(session.code());
      const state = editor().gridState!;
      const labels = wholeMapLabels(state.template);
      // Two load regions in the middle of the planet, which the map's cells cover.
      const range = { from: 'F6', to: 'G7' };
      const exporting = called('export_map', { range });
      await settle();
      const exported = await exporting;
      expect(exported, exported.text).toMatchObject({ isError: false });
      const shown = pictureRange(state, { part: true, ...range });
      if (shown.kind !== 'range') throw new Error('the first load region names a range');
      const inspection = await inspectImportFile(new Blob([exported.text], { type: 'application/json' }), 'map.json');
      if (inspection.status !== 'ready') throw new Error(`the range's file opens: ${inspection.status}`);
      expect(inspection.preview.state.cells, 'the file holds the map a Share Image of the range carries').toEqual(shown.range.map.cells);
      expect([...inspection.preview.state.objects.keys()].sort()).toEqual([...shown.range.map.objects.keys()].sort());

      const before = asked;
      for (const wrong of [{ from: 'Z99', to: labels.to }, { from: labels.from, to: '' }]) {
        const refusing = called('export_map', { range: wrong });
        await settle();
        const answer = await refusing;
        expect(answer).toMatchObject({ isError: true });
        expect(answer.text).toMatch(/^[A-Z].*\.$/);
      }
      expect(asked, 'no notice for a range that names none').toBe(before);
    } finally {
      unmount();
    }
  });

  spec('ASST-140', 'hands the open map or a range out as a Share Image behind the export notice, and stores the map a Share Image carries as a new map beside the open one', async () => {
    const backend = memoryMapBackend();
    __setLiveMaps(createMapLibrary(backend), tabWorld().open().ports);
    let accept = true;
    let asked = 0;
    const unmount = mountShellCommands({ toggleMenu: () => {}, exportNotice: async () => { asked += 1; return accept; } });
    newMap(editorPort, 'hexia');
    try {
      const { session, called } = await program();
      wire(session);
      await begin(session.code());
      const range = { from: 'F6', to: 'G7' };
      const exporting = called('export_share_image', { range });
      await settle();
      const exported = await exporting;
      expect(exported, exported.text).toMatchObject({ isError: false });
      expect(asked, 'the notice was shown').toBe(1);
      expect(exported.image, 'the picture comes back as an image').toMatch(/^data:image\/png;base64,/);
      const picture = exported.image!.replace(/^data:image\/png;base64,/, '');

      const before = editor().gridState;
      const importing = called('import_share_image', { image: picture });
      await settle();
      const stored = await importing;
      expect(stored, stored.text).toMatchObject({ isError: false });
      const id = /map (\S+) in the browser/.exec(stored.text)?.[1];
      expect(editor().gridState, 'the open map stays on screen').toBe(before);
      const entries = await createMapLibrary(backend).list();
      expect(entries.map((entry) => entry.id)).toContain(id);
      const shown = pictureRange(before!, { part: true, ...range });
      if (shown.kind !== 'range') throw new Error('the labels name a range');
      expect(entries.find((entry) => entry.id === id)?.objects, 'the stored map is the range the picture shows').toBe(mapFacts(shown.range.map).objects);

      const notPicture = called('import_share_image', { image: btoa('{"not":"a picture"}') });
      await settle();
      expect(await notPicture).toMatchObject({ isError: true });

      accept = false;
      const drawn = pictures.drawn;
      const declined = called('export_share_image', {});
      await settle();
      const answer = await declined;
      expect(answer).toMatchObject({ isError: true });
      expect(answer.image).toBeUndefined();
      expect(pictures.drawn).toBe(drawn + 1);

      const record = JSON.stringify(useAgentSession.getState().log);
      expect(record.includes(picture), 'the picture crossed beside the calls').toBe(false);
    } finally {
      unmount();
      __setLiveMaps();
    }
  });

  spec('ASST-138', 'offers the file commands to an outside agent alone', () => {
    const files = (deps: ReturnType<typeof makeToolDeps>) => deps.listAppActions!().filter((command) => command.id.startsWith('files.')).map((command) => command.id);
    expect(files(makeToolDeps({ vision: false, session: agentSessionPort }))).toEqual([]);
    expect(files(makeToolDeps({ vision: true, session: agentSessionPort, outside: 'Test Host' }))).toEqual(['files.export_map', 'files.import_map', 'files.export_share_image', 'files.import_share_image', 'files.export_blueprints', 'files.import_blueprints']);
  });

  spec('ASST-111', 'keeps its connection through minutes in which the page ran no code, as a frozen tab or a sleeping computer', async () => {
    const { session, called } = await program();
    let asleep = false;
    wire(session, { answer: (path, answered) => (asleep && path === LIVE_PATHS.poll ? (asleep = false, { status: 0, body: '' }) : (void answered, undefined)) });
    await begin(session.code());
    // Ten minutes pass with the page frozen: its clock moves on and the poll in hand comes back broken.
    asleep = true;
    vi.setSystemTime(Date.now() + 10 * 60_000);
    void session.host().tools();
    await settle(3_000);
    expect(outsideLink.get(), 'the connection stands').toMatchObject({ phase: 'connected' });
    const placing = called('place_object', { catalogId: TREE, x: 3, y: 5 });
    await settle();
    expect(await placing).toMatchObject({ isError: false });
    expect(trees()).toBe(1);
  });

  spec('ASST-113', 'sends an answer again where the program did not take it', async () => {
    const { session, called } = await program();
    let refusals = 2;
    wire(session, { answer: (path) => (path === LIVE_PATHS.answer && refusals-- > 0 ? { status: 500, body: '' } : undefined) });
    await begin(session.code());
    const placing = called('place_object', { catalogId: TREE, x: 3, y: 5 });
    await settle(3_000);
    expect(await placing).toMatchObject({ isError: false });
    expect(trees()).toBe(1);
  });
});
