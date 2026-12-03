// @vitest-environment jsdom
/**
 * `devicePixelRatio` is the screen's own scale times the page zoom. A zoom step rescales the css px,
 * so the window's css size moves against the ratio; a window carried to a screen of another scale
 * keeps its css size. Only the first is a page zoom: the 2D map rescales its camera for it, and a
 * move between a laptop's screen and a monitor must leave the map as it was.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const LOADED = { dpr: 2, width: 1440, height: 900 };

/** The window as the browser reports it: its ratio and its css size. */
function windowAt(dpr: number, width: number, height: number): void {
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: dpr });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

/** The page zoom module as a page loaded at `LOADED` meets it. */
async function loadPage(): Promise<() => number> {
  vi.resetModules();
  windowAt(LOADED.dpr, LOADED.width, LOADED.height);
  return (await import('../../../platform/device/page-zoom')).pageZoom;
}

beforeEach(() => { vi.resetModules(); });
afterEach(() => { windowAt(1, 1024, 768); });

describe('page zoom', () => {
  it('is 1 where nothing changed since load', async () => {
    const pageZoom = await loadPage();
    expect(pageZoom()).toBe(1);
  });

  it('reads a zoom step: the ratio rises and the css size shrinks by the same factor', async () => {
    const pageZoom = await loadPage();
    windowAt(2.5, 1152, 720);
    expect(pageZoom()).toBeCloseTo(1.25, 10);
  });

  it('reads no zoom where the window moves to a screen of half the scale', async () => {
    const pageZoom = await loadPage();
    windowAt(1, 1440, 900);
    expect(pageZoom()).toBe(1);
  });

  it('reads no zoom where the window moves back, after any number of moves', async () => {
    const pageZoom = await loadPage();
    windowAt(1, 1440, 900);
    pageZoom();
    windowAt(2, 1440, 900);
    expect(pageZoom()).toBe(1);
  });

  it('keeps a zoom taken before the window moves to another screen', async () => {
    const pageZoom = await loadPage();
    windowAt(2.5, 1152, 720);
    expect(pageZoom()).toBeCloseTo(1.25, 10);
    windowAt(1.25, 1152, 720);
    expect(pageZoom()).toBeCloseTo(1.25, 10);
  });

  it('reads a screen move as one even when the window was resized by hand before it', async () => {
    const pageZoom = await loadPage();
    windowAt(2, 1200, 800);
    pageZoom();
    windowAt(1, 1200, 800);
    expect(pageZoom()).toBe(1);
  });

  it('reads a screen move that also fits the window to a smaller screen as no zoom', async () => {
    const pageZoom = await loadPage();
    windowAt(1, 1280, 760);
    expect(pageZoom()).toBe(1);
  });
});
