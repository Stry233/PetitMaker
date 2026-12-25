// @vitest-environment jsdom
/** The stored map a tab is opened for rides in the address's fragment, which no server is sent, and leaves the address once read. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newTabSharesStorage, openTabForMap, takeWantedMap } from '../../../../platform/device/tab/page-address';

const MAP = 'm_3fa9c1-QxZ';
const at = (rest: string): void => history.replaceState(null, '', `${location.pathname}${rest}`);

afterEach(() => {
  vi.restoreAllMocks();
  at('');
});

describe('the address of a tab opened for a stored map', () => {
  it('names the map in its fragment and sends the site no query', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(openTabForMap(MAP)).toBe(true);
    const address = new URL(String(open.mock.calls[0]![0]), location.href);
    expect(address.hash).toBe(`#open=${MAP}`);
    expect(address.search).toBe('');
    expect(open.mock.calls[0]![2]).toBe('noopener');
  });

  it('says a new tab shares this page\'s storage where the page is the top-level one or framed by its own origin', () => {
    expect(newTabSharesStorage()).toBe(true);
    vi.spyOn(window, 'top', 'get').mockReturnValue({ location: { origin: location.origin } } as unknown as Window);
    expect(newTabSharesStorage()).toBe(true);
  });

  it('says a new tab does not share this page\'s storage where a page of another origin frames it', () => {
    // A browser may keep a frame's storage apart by the site that holds it; reading that page's address is refused.
    const another = { get location(): Location { throw new DOMException('Blocked a frame from accessing a cross-origin frame.', 'SecurityError'); } };
    vi.spyOn(window, 'top', 'get').mockReturnValue(another as unknown as Window);
    expect(newTabSharesStorage()).toBe(false);
    vi.spyOn(window, 'top', 'get').mockReturnValue({ location: { origin: 'https://holder.example' } } as unknown as Window);
    expect(newTabSharesStorage()).toBe(false);
  });

  it('opens no tab for something that is not a map id', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(openTabForMap('m 1/../x')).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('reads the map and takes its name out of the address, keeping the query the page came with', () => {
    at(`?lang=zh#open=${MAP}`);
    expect(takeWantedMap()).toBe(MAP);
    expect(location.hash).toBe('');
    expect(location.search).toBe('?lang=zh');
    expect(takeWantedMap()).toBeNull();
  });

  it('reads no map from a query', () => {
    at(`?open=${MAP}`);
    expect(takeWantedMap()).toBeNull();
    expect(location.search).toBe(`?open=${MAP}`);
  });

  it('leaves a fragment that is not its own as it is', () => {
    at('#pair=ABCD-1234');
    expect(takeWantedMap()).toBeNull();
    expect(location.hash).toBe('#pair=ABCD-1234');
  });

  it('takes a malformed map name out of the address and opens none', () => {
    at('#open=not%20an%20id');
    expect(takeWantedMap()).toBeNull();
    expect(location.hash).toBe('');
  });
});
