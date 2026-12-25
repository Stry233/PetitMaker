// @vitest-environment jsdom
/** The offline edition keeps no mark of a visit: a host's container may end a page with no leave
 *  at every close, which would make every start one after such an end. */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../platform/build/edition', async (real) => ({
  ...await real<typeof import('../../../../platform/build/edition')>(),
  IS_LITE: true,
}));

afterEach(() => { sessionStorage.clear(); });

describe('the tab\'s visit mark in the offline edition', () => {
  it('reads no visit as ended without a leave, and stands no mark', async () => {
    sessionStorage.setItem('petit-planet-visit', '1');
    const { __resetVisitMark, unleftVisits, watchVisit } = await import('../../../../platform/device/tab/visit-mark');
    __resetVisitMark();
    expect(unleftVisits()).toBe(0);
    sessionStorage.clear();
    const stop = watchVisit();
    expect(sessionStorage.getItem('petit-planet-visit')).toBeNull();
    stop();
  });

  it('asks the browser for no lock, whatever a mark names', async () => {
    const asked = vi.fn();
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: asked, query: asked } });
    try {
      sessionStorage.setItem('petit-planet-visit', '1 petit-visit:earlier');
      const { __resetVisitMark, lastVisitEnded, watchVisit } = await import('../../../../platform/device/tab/visit-mark');
      __resetVisitMark();
      expect(await lastVisitEnded()).toBe(false);
      watchVisit()();
      expect(asked).not.toHaveBeenCalled();
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  });
});
