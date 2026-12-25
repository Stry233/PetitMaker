// @vitest-environment jsdom
/**
 * A map link to the app's own site: the map travels in the address's fragment, which reaches no
 * server, and the site reads it from the fragment or, as the Bilibili Toy's links carry it, the query.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import { copyMapLink } from '../../../editor/export/delivery/place-delivery';
import { shareMapLink } from '../../../editor/export/picture/image-export';
import { createTextReviewSession } from '../../../editor/review/text-session';
import { DEFAULT_EXPORT_OPTIONS } from '../../../io/export/options-store';
import { takeArrivingMapCode } from '../../../editor/opening/link-import';
import { planetNaming } from '../../../editor/planet/planet-names';
import { exportableState } from '../../../io/export/exportable';
import { inspectMapLink } from '../../../io/import/file';
import { canonicalize } from '../../../io/save/canonical';
import { CURRENT_VERSION } from '../../../io/save/format';
import { mapLinkCode, mapSiteLinkFor, withoutMapLink } from '../../../io/share';
import { MAX_MAP_SITE_LINK, decodeMapLinkCode } from '../../../io/share/link';
import { decodeMapPayload } from '../../../io/share/codec/payload';
import { TerrainType } from '../../../core/model/types';
import { translateFor } from '../../../i18n/context';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { createDefaultRegistry } from '../../../rules';
import { getPlaceableWhere } from '../../../state/catalog/catalog';
import { createExecutor } from '../../../state/executor';
import { setStoreState } from '../../_support/store';
import { useEditorStore } from '../../../state/store';
import { forgetMapReview } from '../../../editor/review/map-review';
import { stopLinkMapChecks } from '../../../editor/export/delivery/link-map-check';
import { liveMapCheck } from '../../../editor/review/edition-review';
import { mapReviewKey } from '../../../editor/review/map-session';
import { mapRevisionOf } from '../../../core/model/grid-model';

// The on-device map check, answered as the test says; by default as it answers in this environment.
// The on-device map check: its capture names what it read (the map as it stood, the notes, the
// illustration) and its verdict is the test's, by default a pass for the map alone and, for the
// picture, that the check could not finish, as it answers in this environment.
const mapCheck = vi.hoisted(() => {
  type Views = { illustration: boolean; annotations: boolean; map: unknown };
  const real = async (views: Views, _signal: AbortSignal): Promise<{ status: string; kind?: string }> =>
    ({ status: views.illustration ? 'unavailable' : 'clear' });
  return { review: vi.fn(real), real };
});
vi.mock('../../../editor/review/map-capture', async () => {
  const { useEditorStore: store } = await import('../../../state/store');
  return {
    captureReviewViews: async (illustration: boolean, annotations = true) => [
      { width: 1, height: 1, pixels: new Uint8ClampedArray(4), illustration, annotations, map: store.getState().gridState },
    ],
  };
});
vi.mock('../../../pipelines/moderation', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation')>(),
  reviewMap: (views: { illustration: boolean; annotations: boolean; map: unknown }[], signal: AbortSignal) => mapCheck.review(views[0]!, signal),
}));

// A keystroke landing while the link's code is compressed, which yields to the event loop.
const duringEncode = vi.hoisted(() => ({ hook: null as null | (() => void) }));
vi.mock('../../../io/share/codec/zlib', async (original) => {
  const real = await original<typeof import('../../../io/share/codec/zlib')>();
  return { ...real, deflate: async (...args: Parameters<typeof real.deflate>) => {
    const hook = duringEncode.hook;
    duringEncode.hook = null;
    hook?.();
    return real.deflate(...args);
  } };
});

// The text check, which answers at once unless a test answers it by hand; a stop rejects it as an abort.
const textCheck = vi.hoisted(() => ({ answer: 'allowed' as 'allowed' | 'by hand', asked: [] as string[] }));
vi.mock('../../../pipelines/moderation/text-check', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation/text-check')>(),
  reviewText: (parts: { text: string }[], signal: AbortSignal) => new Promise((resolve, reject) => {
    textCheck.asked.push(parts[0]?.text ?? '');
    signal.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')), { once: true });
    if (textCheck.answer === 'allowed') resolve({ allowed: true });
  }),
}));

const SITE = 'https://petitmaker.example';
const META = { appVersion: 'test', saveVersion: CURRENT_VERSION, createdAt: '2026-01-01T00:00:00.000Z' };

function smallMap() {
  const state = createGridState(getMapTemplate('hexia'));
  for (let x = 20; x < 24; x++) state.cells[20]![x]!.terrain = { type: TerrainType.Mountain, elevation: 1 };
  return state;
}

/** A map with `count` objects laid without asking the rules, more than a player's map holds: what it
 *  takes to outgrow a link. */
function crowdedMap(count: number) {
  const state = createGridState(getMapTemplate('hexia'));
  const items = getPlaceableWhere(() => true);
  const rows = state.cells.length, width = state.cells[0]!.length;
  let seed = 7;
  const next = (below: number) => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * below);
  for (let i = 0; i < count; i++) {
    state.objects.set(`crowd-${i}`, {
      id: `crowd-${i}`, catalogId: items[next(items.length)]!.id, position: { x: next(width), y: next(rows) }, rotation: ([0, 90, 180, 270] as const)[next(4)]!, elevation: 0,
    });
  }
  return state;
}

afterEach(() => { history.replaceState(null, '', '/'); });

describe('a map link to the app\'s own site', () => {
  spec('FILE-59', 'carries the map in the fragment, so the address a server sees holds none of it', async () => {
    const state = smallMap();
    const link = new URL((await mapSiteLinkFor(SITE, exportableState(state, planetNaming('en')), null, META))!);
    expect(`${link.origin}${link.pathname}${link.search}`).toBe(`${SITE}/`);
    const opened = await inspectMapLink(mapLinkCode(link.search, link.hash)!);
    if (opened.status !== 'ready') throw new Error(`link refused: ${opened.status}`);
    expect(canonicalize(opened.preview.state).cells).toEqual(canonicalize(state).cells);
  });

  spec('FILE-59', 'reads no code longer than the longest address measured to open whole', () => {
    expect(decodeMapLinkCode('A'.repeat(MAX_MAP_SITE_LINK))).not.toBeNull();
    expect(decodeMapLinkCode('A'.repeat(MAX_MAP_SITE_LINK + 4))).toBeNull();
  });

  spec('FILE-59', 'says a map is too large for a link and copies nothing where its address would run past that', async () => {
    const state = crowdedMap(32_000);
    expect(await mapSiteLinkFor(SITE, exportableState(state, planetNaming('en')), null, META)).toBeNull();
    setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
    const said: string[] = [];
    const stop = setToastPresenter((text) => { said.push(text); });
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      await copyMapLink();
    } finally {
      stop();
    }
    expect(said).toEqual([translateFor('en', 'delivery.link_too_large')]);
    expect(writeText).not.toHaveBeenCalled();
  });

  spec('FILE-59', 'copies a link that holds the map only without its design notes, and says that they were left out', async () => {
    const link = (of: ReturnType<typeof crowdedMap>) => mapSiteLinkFor(SITE, exportableState(of, planetNaming('en')), null, META);
    // The most crowded map a link still holds: no room is left beside it.
    let fits = 16_000, past = 32_000;
    expect(await link(crowdedMap(fits))).not.toBeNull();
    while (past - fits > 16) {
      const middle = (fits + past) >> 1;
      if (await link(crowdedMap(middle))) fits = middle; else past = middle;
    }
    const state = crowdedMap(fits);
    setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
    const said: string[] = [];
    const stop = setToastPresenter((text) => { said.push(text); });
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const notes = { jobs: [{ order: 'A pond under the hill, with a fall into it from the terrace above.', summary: 'The pond is dug and the fall runs into it; the terrace has a path down its west side.' }] };
    try {
      await copyMapLink(undefined, { designNotes: notes });
    } finally {
      stop();
    }
    expect(said).toEqual([translateFor('en', 'export.design_notes_link_omitted')]);
    const copied = new URL(writeText.mock.calls[0]![0]);
    const carried = await decodeMapPayload(decodeMapLinkCode(mapLinkCode(copied.search, copied.hash)!)!);
    expect(carried.designNotes).toBeUndefined();
  });

  spec('FILE-58', 'takes the code from the fragment or the query, and off the address, leaving what else the address holds', () => {
    history.replaceState(null, '', '/?lang=zh#map=AAAA');
    expect(takeArrivingMapCode()).toBe('AAAA');
    expect(`${location.pathname}${location.search}${location.hash}`).toBe('/?lang=zh');
    history.replaceState(null, '', '/index.html?map=BBBB&lang=zh#about');
    expect(takeArrivingMapCode()).toBe('BBBB');
    expect(`${location.pathname}${location.search}${location.hash}`).toBe('/index.html?lang=zh#about');
    expect(takeArrivingMapCode()).toBeNull();
    expect(withoutMapLink('?lang=zh', '#about')).toBe('?lang=zh#about');
  });
});

describe('a map link and the map check an export runs', () => {
  let said: string[] = [];
  let stop = (): void => {};
  const writeText = vi.fn(async (_text: string) => {});
  const BLOCKED = { status: 'blocked', kind: 'image' } as const;
  /** The open map with a ridge `length` cells long: each length is a map of its own. */
  const openMap = (length: number) => {
    const state = createGridState(getMapTemplate('hexia'));
    for (let x = 20; x < 20 + length; x++) state.cells[20]![x]!.terrain = { type: TerrainType.Mountain, elevation: 1 };
    state.cellsVersion = length;
    setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
    return state;
  };
  beforeEach(() => {
    said = [];
    stop = setToastPresenter((text) => { said.push(text); });
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    forgetMapReview();
    stopLinkMapChecks();
    textCheck.answer = 'allowed';
    textCheck.asked = [];
    openMap(4);
  });
  afterEach(() => { stop(); mapCheck.review.mockReset().mockImplementation(mapCheck.real); });

  spec('FILE-59', 'copies no link of a map the check holds, and says what the export says of it', async () => {
    mapCheck.review.mockResolvedValue(BLOCKED);
    await copyMapLink();
    expect(writeText).not.toHaveBeenCalled();
    expect(said).toEqual([translateFor('en', 'export.map_check.blocked')]);
  });

  spec('FILE-59', 'copies the link where the check could not finish, and says so in the export\'s words', async () => {
    mapCheck.review.mockResolvedValue({ status: 'unavailable' });
    await copyMapLink();
    expect(writeText).toHaveBeenCalledOnce();
    expect(said).toEqual([translateFor('en', 'delivery.link_copied'), translateFor('en', 'export.map_check.unavailable')]);
  });

  spec('FILE-59', 'copies a second link of the same map at once after a check that could not finish, as a press whose copy came too late tries again', async () => {
    mapCheck.review.mockResolvedValue({ status: 'unavailable' });
    await copyMapLink();
    mapCheck.review.mockImplementation(() => new Promise(() => {}));
    await copyMapLink();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(said.slice(2)).toEqual([translateFor('en', 'delivery.link_copied'), translateFor('en', 'export.map_check.unavailable')]);
  });

  spec('FILE-59', 'holds the link of a map whose planning annotations the check holds only while the link carries them', async () => {
    mapCheck.review.mockImplementation(async (views: { annotations: boolean }) => (views.annotations ? BLOCKED : { status: 'clear' }));
    await copyMapLink();
    expect(writeText).not.toHaveBeenCalled();
    await copyMapLink(Promise.resolve(true), { annotations: false });
    expect(writeText).toHaveBeenCalledOnce();
  });

  spec('FILE-59', 'checks the map as it stands when the link is made, not as it stood at the press', async () => {
    const pressed = useEditorStore.getState().gridState;
    mapCheck.review.mockImplementation(async (views: { map: unknown }) => (views.map === pressed ? { status: 'clear' } : BLOCKED));
    let answer = (_may: boolean): void => {};
    const run = copyMapLink(new Promise<boolean>((resolve) => { answer = resolve; }));
    openMap(6);
    answer(true);
    await run;
    expect(writeText).not.toHaveBeenCalled();
    expect(said).toEqual([translateFor('en', 'export.map_check.blocked')]);
  });

  /** The map a copied link opens. */
  const opened = async (link: string) => {
    const address = new URL(link);
    const found = await inspectMapLink(mapLinkCode(address.search, address.hash)!);
    if (found.status !== 'ready') throw new Error(`the link opened ${found.status}`);
    return found.preview.state;
  };
  const ridgeOf = (state: { cells: { terrain: { type: TerrainType } | null }[][] }) =>
    state.cells.flat().filter((cell) => cell.terrain?.type === TerrainType.Mountain).length;
  /** Sets the live map's title and description in place, as typing them in Save and share does. */
  const write = (title: string) => useEditorStore.getState().setMapNotes({ title, description: '' });

  spec('FILE-59', 'checks again a map changed while its check ran, and the link carries that map', async () => {
    const pressed = useEditorStore.getState().gridState;
    let release = (): void => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    mapCheck.review.mockImplementation(async (views: { map: unknown }) => {
      if (views.map !== pressed) return { status: 'clear' };
      await held;
      return BLOCKED;
    });
    const run = copyMapLink();
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalledOnce());
    const changed = openMap(6);
    release();
    await run;
    expect(mapCheck.review).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenCalledOnce();
    expect(ridgeOf(await opened(writeText.mock.calls[0]![0]))).toBe(ridgeOf(changed));
    expect(ridgeOf(changed)).not.toBe(ridgeOf(pressed!));
    expect(said).toEqual([translateFor('en', 'delivery.link_copied')]);
  });

  /** The window's own check of the live map's pictures, as Save and share runs it, with `illustration` chosen. */
  const windowCheck = (illustration: string | null) => {
    const { gridState: map, annotationsEpoch } = useEditorStore.getState();
    return liveMapCheck!.review({ illustration: illustration !== null, annotations: true }, new AbortController().signal,
      { map: map!, key: mapReviewKey({ revision: mapRevisionOf(map), notes: annotationsEpoch, illustration }) });
  };

  spec('FILE-59', 'takes the verdict of the window\'s check line on the pictures the link carries, and says nothing more of a map that line holds', async () => {
    mapCheck.review.mockImplementation(() => new Promise(() => {}));
    const { gridState: map, annotationsEpoch } = useEditorStore.getState();
    const key = mapReviewKey({ revision: mapRevisionOf(map), notes: annotationsEpoch, illustration: null });
    await copyMapLink(Promise.resolve(true), { checked: { map, key, status: 'clear' } });
    expect(writeText).toHaveBeenCalledOnce();
    await copyMapLink(Promise.resolve(true), { checked: { map, key, status: 'blocked' } });
    expect(writeText).toHaveBeenCalledOnce();
    expect(mapCheck.review).not.toHaveBeenCalled();
    expect(said).toEqual([translateFor('en', 'delivery.link_copied')]);
  });

  spec('FILE-59', 'copies at once after its own check passed, though the picture\'s check of an illustration ended later', async () => {
    mapCheck.review.mockImplementation(async () => ({ status: 'clear' }));
    void windowCheck(null);
    await windowCheck('take-1');
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    mapCheck.review.mockImplementation(() => new Promise(() => {}));
    await copyMapLink();
    expect(writeText).toHaveBeenCalledOnce();
  });

  spec('FILE-59', 'copies at once after its own check passed, though a check of a map no longer open ended later', async () => {
    mapCheck.review.mockImplementation(async () => ({ status: 'clear' }));
    const earlier = useEditorStore.getState().gridState!;
    openMap(6);
    void windowCheck(null);
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    await liveMapCheck!.review({ illustration: false, annotations: true }, new AbortController().signal, { map: earlier, key: 'earlier' });
    mapCheck.review.mockImplementation(() => new Promise(() => {}));
    await copyMapLink();
    expect(writeText).toHaveBeenCalledOnce();
  });

  spec('FILE-59', 'runs one check where the link\'s check and the window\'s check ask for the same pictures at once', async () => {
    let release = (): void => {};
    mapCheck.review.mockImplementation(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
    const pressed = copyMapLink();
    const window = windowCheck(null);
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    expect(await window).toEqual({ status: 'clear' });
    await pressed;
    expect(writeText).toHaveBeenCalledOnce();
    expect(mapCheck.review).toHaveBeenCalledOnce();
  });

  spec('FILE-59', 'copies no title the words\' check did not see, typed while the map check ran', async () => {
    write('checked title');
    let release = (): void => {};
    mapCheck.review.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
    const run = copyMapLink(Promise.resolve(true));
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalledOnce());
    write('unchecked title');
    release();
    await run;
    expect(writeText).not.toHaveBeenCalled();
  });

  spec('FILE-59', 'carries the words that were checked, though others were typed while the link was made', async () => {
    write('checked title');
    useEditorStore.getState().gridState!.annotations = { items: [{ kind: 'chip', id: 't1', x: 5.5, y: 6, tag: 'plaza', size: 'l', color: '#FFB347' }], visible: true, locked: false } as never;
    duringEncode.hook = () => write('typed while it was made');
    await copyMapLink(Promise.resolve(true), {}, async () => null);
    expect((await opened(writeText.mock.calls[0]![0])).notes?.title).toBe('checked title');
  });

  spec('FILE-59', 'checks the words again where they changed while their check ran, and copies the newest that pass', async () => {
    write('checked title');
    let release = (): void => {};
    mapCheck.review.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
    const asked: string[] = [];
    const checkWords = async (parts: { text: string }[]) => {
      asked.push(parts[0]!.text);
      if (asked.length > 1) return null;
      write('a garden by the sea, again');
      return 'unavailable' as const;
    };
    const run = copyMapLink(Promise.resolve(true), {}, checkWords);
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalled());
    write('a garden by the sea');
    release();
    await run;
    expect(asked).toEqual(['a garden by the sea', 'a garden by the sea, again']);
    expect((await opened(writeText.mock.calls[0]![0])).notes?.title).toBe('a garden by the sea, again');
  });

  spec('FILE-59', 'For a friend holds the link and tells the words\' refusal where words typed during the map check are refused', async () => {
    write('checked title');
    let release = (): void => {};
    mapCheck.review.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
    const refusal = { allowed: false, fields: ['title'] } as never;
    const checkText = vi.fn(async (parts: { text: string }[]) => (parts.some((part) => part.text.includes('refused')) ? refusal : { allowed: true }));
    const outcome = shareMapLink({ ...DEFAULT_EXPORT_OPTIONS, notes: { title: 'checked title', description: '' } } as never,
      { share: copyMapLink, inPress: true }, checkText as never);
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalled());
    write('refused words');
    release();
    expect(await outcome).toEqual({ status: 'held', issue: refusal });
    expect(writeText).not.toHaveBeenCalled();
  });

  spec('FILE-59', 'carries the words and planning annotations that were checked, though they were changed in place while the link was made', async () => {
    write('checked title');
    const map = useEditorStore.getState().gridState!;
    map.annotations = { items: [{ kind: 'chip', id: 't1', x: 5.5, y: 6, tag: 'plaza', size: 'l', color: '#FFB347' }], visible: true, locked: false } as never;
    duringEncode.hook = () => {
      map.notes!.title = 'changed in place';
      (map.annotations!.items as unknown[]).push({ kind: 'chip', id: 't2', x: 7.5, y: 8, tag: 'plaza', size: 'l', color: '#FFB347' });
    };
    await copyMapLink(Promise.resolve(true), {}, async () => null);
    expect(said).toEqual([translateFor('en', 'delivery.link_copied')]);
    const carried = await opened(writeText.mock.calls[0]![0]);
    expect(carried.notes?.title).toBe('checked title');
    expect(carried.annotations?.items).toHaveLength(1);
  });

  spec('FILE-59', 'For a friend reports the link copied where a refusal answered for words already taken out', async () => {
    write('checked title');
    let release = (): void => {};
    mapCheck.review.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
    let answerLate = (): void => {};
    const refusal = { allowed: false, fields: ['title'] };
    const checkText = vi.fn((parts: { text: string }[]) => (parts.some((part) => part.text.includes('refused'))
      ? new Promise((resolve) => { answerLate = () => resolve(refusal); }) : Promise.resolve({ allowed: true })));
    const outcome = shareMapLink({ ...DEFAULT_EXPORT_OPTIONS, notes: { title: 'checked title', description: '' } } as never,
      { share: copyMapLink, inPress: true }, checkText as never);
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalled());
    write('refused words');
    release();
    await vi.waitFor(() => expect(checkText.mock.calls.some(([parts]) => parts.some((part) => part.text.includes('refused')))).toBe(true));
    write('');
    answerLate();
    expect(await outcome).toEqual({ status: 'done' });
    expect(writeText).toHaveBeenCalledOnce();
  });

  spec('FILE-59', 'waits while the words are composed, and checks and carries the text once it is committed', async () => {
    const session = createTextReviewSession();
    const words = (title: string) => [{ field: 'title' as const, text: title }, { field: 'footer' as const, text: 'by me' }];
    write('checked title');
    session.watch({ open: true, parts: words('checked title'), composing: false });
    let release = (): void => {};
    mapCheck.review.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
    textCheck.answer = 'by hand';
    let composing = false;
    const outcome = shareMapLink({ ...DEFAULT_EXPORT_OPTIONS, notes: { title: 'checked title', description: '' } } as never,
      { share: copyMapLink, inPress: true }, (parts) => session.check(parts), () => ({ composing }));
    await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalled());
    write('a garden');
    release();
    await vi.waitFor(() => expect(textCheck.asked).toContain('a garden'));
    // A composition starts: the window watches it, which stops the check of the words before it.
    composing = true;
    write('a garden \u3042');
    session.watch({ open: true, parts: words('a garden \u3042'), composing: true });
    textCheck.answer = 'allowed';
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(writeText).not.toHaveBeenCalled();
    expect(textCheck.asked).not.toContain('a garden \u3042');
    write('a garden by the sea');
    composing = false;
    session.watch({ open: true, parts: words('a garden by the sea'), composing: false });
    expect(await outcome).toEqual({ status: 'done' });
    expect((await opened(writeText.mock.calls[0]![0])).notes?.title).toBe('a garden by the sea');
    session.release();
  });

  spec('FILE-59', 'checks again a title typed or switched on while the map check ran, and carries it only once it passes', async () => {
    const checked: string[] = [];
    const checkWords = vi.fn(async (parts: { text: string }[]) => {
      checked.push(parts.map((part) => part.text).join('|'));
      return parts.some((part) => part.text.includes('refused')) ? 'unavailable' as const : null;
    });
    let notes = false;
    for (const [typed, lands] of [['a garden by the sea', true], ['refused words', false]] as const) {
      writeText.mockClear();
      write('checked title');
      notes = false;
      let release = (): void => {};
      mapCheck.review.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: 'clear' }; });
      forgetMapReview();
      const run = copyMapLink(Promise.resolve(true), () => ({ notes }), checkWords);
      await vi.waitFor(() => expect(mapCheck.review).toHaveBeenCalled());
      write(typed);
      notes = true;
      release();
      await run;
      expect(checked.at(-1)).toBe(typed);
      if (lands) expect((await opened(writeText.mock.calls[0]![0])).notes?.title).toBe(typed);
      else expect(writeText).not.toHaveBeenCalled();
      mapCheck.review.mockClear();
    }
  });
});
