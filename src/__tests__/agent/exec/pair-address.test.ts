// @vitest-environment jsdom
/**
 * A pairing link in the page's address: what the page does with the fragment as it opens and when
 * the fragment changes, read through the page's own link and the editor's store.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { watchPairAddress } from '../../../agent/boot';
import { outsideLink } from '../../../agent/exec/live-link';
import { pairingCode, pairingLink, readPairingFragment } from '../../../agent/exec/live-wire';
import { useEditorStore } from '../../../state/store';
import { spec } from '../../_support/spec';

const CODE = pairingCode(47_001, 'ABCDEFGHJKMN');
const PAGE = '/editor?map=kept';
/** A turn of the event loop, which the link's lazy load and its command take. */
const settle = async (): Promise<void> => { await vi.dynamicImportSettled(); await new Promise((done) => setTimeout(done, 0)); };
const fragmentOf = (link: string): string => link.slice(link.indexOf('#'));

/** Puts `fragment` in the address as a followed link does, with the event a browser sends. */
function follow(fragment: string): void {
  history.replaceState(null, '', `${PAGE}${fragment}`);
  dispatchEvent(new HashChangeEvent('hashchange'));
}

describe('a pairing link in the address', () => {
  let stop = (): void => {};
  let requests: string[] = [];

  beforeEach(() => {
    requests = [];
    vi.stubGlobal('fetch', (url: string) => { requests.push(url); return new Promise(() => {}); });
    history.replaceState(null, '', PAGE);
    useEditorStore.getState().setAssistantOpen(false);
  });
  afterEach(() => {
    stop();
    outsideLink.end(); outsideLink.end();
    vi.unstubAllGlobals();
  });

  spec('ASST-121', 'reads only a fragment that is exactly a whole code', () => {
    expect(readPairingFragment(fragmentOf(pairingLink('https://site.example', CODE)))).toBe(CODE);
    expect(readPairingFragment(`#pair=${CODE.toLowerCase()}`)).toBe(CODE.toLowerCase());
    for (const other of ['', '#', '#pair=', `#pair=${CODE.slice(1)}`, `#pair=${CODE}&next=1`, `#pair=${CODE}%20`, `#pair= ${CODE}`, `#code=${CODE}`, `#/pair=${CODE}`, `#PAIR=${CODE}`, '#pair=0000-0000-0000-0000']) {
      expect(readPairingFragment(other), other).toBeUndefined();
    }
  });

  spec('ASST-121', 'as the page opens, takes the code out of the address, fills the pairing step and opens the panel, and begins nothing', async () => {
    history.replaceState(null, '', `${PAGE}${fragmentOf(pairingLink('', CODE))}`);
    stop = watchPairAddress();
    expect(`${location.pathname}${location.search}${location.hash}`, 'removed at once, the rest of the address kept').toBe(PAGE);
    await settle();
    expect(outsideLink.get()).toEqual({ phase: 'waiting', offered: CODE });
    expect(useEditorStore.getState().assistantOpen).toBe(true);
    expect(requests, 'nothing is asked of the user\'s machine before the user begins').toEqual([]);
  });

  spec('ASST-121', 'reads a link followed while the page is open, written in any case', async () => {
    stop = watchPairAddress();
    await settle();
    expect(outsideLink.get()).toEqual({ phase: 'off' });
    follow(`#pair=${CODE.toLowerCase()}`);
    expect(location.hash).toBe('');
    await settle();
    expect(outsideLink.get()).toEqual({ phase: 'waiting', offered: CODE });
    expect(requests).toEqual([]);
  });

  spec('ASST-121', 'leaves any other fragment as it is', async () => {
    stop = watchPairAddress();
    for (const other of ['#section', `#pair=${CODE.slice(0, 9)}`, `#pair=${CODE}&next=1`, `#code=${CODE}`]) {
      follow(other);
      await settle();
      expect(location.hash, other).toBe(other);
      expect(outsideLink.get(), other).toEqual({ phase: 'off' });
      expect(useEditorStore.getState().assistantOpen, other).toBe(false);
    }
    expect(requests).toEqual([]);
  });

  spec('ASST-121', 'drops the code while a connection is being made, which keeps its place', async () => {
    stop = watchPairAddress();
    outsideLink.begin(CODE);
    expect(outsideLink.get()).toEqual({ phase: 'connecting' });
    const asked = [...requests];
    follow(`#pair=${pairingCode(47_002, 'NMKJHGFEDCBA')}`);
    await settle();
    expect(location.hash, 'the code still leaves the address').toBe('');
    expect(outsideLink.get()).toEqual({ phase: 'connecting' });
    expect(requests, 'no request for the link\'s code').toEqual(asked);
    expect(useEditorStore.getState().assistantOpen).toBe(false);
  });
});

describe('a pairing link in an edition without the live connection', () => {
  afterEach(() => { vi.doUnmock('../../../platform/build/edition'); vi.resetModules(); });

  spec('ASST-121', 'is not read: the address stays and nothing opens', async () => {
    vi.resetModules();
    vi.doMock('../../../platform/build/edition', async (original) => ({ ...await original<object>(), SUPPORTS_OUTSIDE_AGENT: false }));
    const boot = await import('../../../agent/boot');
    const link = (await import('../../../agent/exec/live-link')).outsideLink;
    const store = (await import('../../../state/store')).useEditorStore;
    const fragment = `#pair=${CODE}`;
    history.replaceState(null, '', `${PAGE}${fragment}`);
    const stop = boot.watchPairAddress();
    dispatchEvent(new HashChangeEvent('hashchange'));
    await settle();
    stop();
    expect(location.hash).toBe(fragment);
    expect(link.get()).toEqual({ phase: 'off' });
    expect(link.offer(CODE)).toBe(false);
    expect(store.getState().assistantOpen).toBe(false);
  });
});
