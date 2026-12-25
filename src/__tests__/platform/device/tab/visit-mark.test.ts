// @vitest-environment jsdom
/** The tab's mark of a visit on screen: what a start reads of the visit before it, as the page is
 *  hidden, shown, left, kept in the back-forward cache and ended without a leave. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetVisitMark, unleftVisits, watchVisit } from '../../../../platform/device/tab/visit-mark';

let stop = (): void => {};
let shown = true;

/** The page comes into view or goes out of it, as a tab switch or a locked screen makes it. */
function show(visible: boolean): void {
  shown = visible;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** The page is left: a reload, another address, a closed tab, or the back-forward cache where `kept`. */
function leave(kept = false): void {
  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: kept }));
}

/** The page ends where it stands, with no event: the browser or the device ended it. */
function end(): void {
  stop();
  stop = () => {};
}

/** The next page of the same tab starts: what it reads of the visit before it. */
function start(): number {
  __resetVisitMark();
  const found = unleftVisits();
  stop = watchVisit();
  return found;
}

beforeEach(() => {
  sessionStorage.clear();
  shown = true;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (shown ? 'visible' : 'hidden') });
  __resetVisitMark();
});
afterEach(() => {
  stop();
  stop = () => {};
  sessionStorage.clear();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('the mark of a visit on screen', () => {
  it('reads no such end at a tab\'s first start', () => {
    expect(start()).toBe(0);
  });

  it('reads one after a visit that ended on screen without a leave, and two after the next ended so too', () => {
    start();
    end();
    expect(start()).toBe(1);
    end();
    expect(start()).toBe(2);
    end();
    expect(start()).toBe(3);
  });

  it('reads none after a page that was left: a reload, another address or a closed tab', () => {
    start();
    leave();
    end();
    expect(start()).toBe(0);
  });

  it('starts counting anew once a visit was left', () => {
    start();
    end();
    expect(start()).toBe(1);
    leave();
    end();
    expect(start()).toBe(0);
  });

  it('reads none after a page that ended while hidden, and one where it had come back into view', () => {
    start();
    show(false);
    end();
    expect(start()).toBe(0);
    show(false);
    show(true);
    end();
    expect(start()).toBe(1);
  });

  it('counts a page back from the back-forward cache as on screen again', () => {
    start();
    leave(true);
    expect(sessionStorage.length, 'a page in the cache has left').toBe(0);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    end();
    expect(start()).toBe(1);
  });

  it('keeps one answer for the whole page, whatever is written since', () => {
    start();
    end();
    expect(start()).toBe(1);
    expect(unleftVisits()).toBe(1);
    show(false);
    expect(unleftVisits()).toBe(1);
  });

  it('is the tab\'s own: a tab with other storage reads nothing of it', () => {
    start();
    end();
    // Another tab has its own session storage, which holds nothing of this one's.
    sessionStorage.clear();
    expect(start()).toBe(0);
  });

  it('writes nothing a start would count where the page starts hidden', () => {
    shown = false;
    start();
    end();
    expect(start()).toBe(0);
  });
});
