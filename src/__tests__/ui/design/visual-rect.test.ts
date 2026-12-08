// @vitest-environment jsdom
/** Screen rects under CSS zoom on an engine that measures a zoomed subtree in its own pixels. */
import { afterEach, describe, expect, it } from 'vitest';
import { poseLegacyZoom } from '../../_support/legacy-zoom';
import { effectiveZoom, visualRect } from '../../../ui/design/visual-rect';
import { __resetZoomedRectsProbe } from '../../../platform/device/browser-env';

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; document.body.replaceChildren(); __resetZoomedRectsProbe(); });

/** An element whose rect reads `width` by `height` at the window's top left. */
function box(width: number, height: number, parent: Element = document.body): HTMLElement {
  const el = document.createElement('div');
  parent.appendChild(el);
  el.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) });
  return el;
}

describe('visualRect on a legacy-zoom engine', () => {
  it('ignores the zoom an engine reports on the root for the screen\'s pixel ratio', () => {
    // vivo's browser (Chromium 87) reports the device pixel ratio as the root's computed zoom.
    const zoomed = box(100, 40);
    const plain = box(70, 69);
    restore = poseLegacyZoom((el) => (el === document.documentElement ? 2.8125 : el === zoomed ? 1.25 : 1));
    expect(effectiveZoom(plain)).toBe(1);
    expect(visualRect(plain).width).toBe(70);
    expect(effectiveZoom(zoomed)).toBe(1.25);
    expect(visualRect(zoomed).width).toBe(125);
  });
});

/** An element `width` px wide in its own layout, under a parent zoomed by `zoom`, whose rect reads `drawn`. */
function zoomedBox(width: number, zoom: number, drawn: number): HTMLElement {
  const parent = document.createElement('div');
  parent.style.zoom = String(zoom);
  document.body.appendChild(parent);
  const el = box(drawn, 10, parent);
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: width });
  return el;
}

describe('visualRect on an engine that measures zoomed rects in screen pixels', () => {
  it('takes a small box\'s screen reading as it is, though it is within a px of its own width', () => {
    // 6 px under zoom 1.15 draws 6.9 px: the two conventions differ by under a px, so the reading is not
    // one in the element's own pixels to scale again.
    expect(visualRect(zoomedBox(6, 1.15, 6.9)).width).toBeCloseTo(6.9);
  });

  it('scales a reading that matches the element\'s own width under a zoom that tells them apart', () => {
    expect(visualRect(zoomedBox(100, 1.25, 100)).width).toBeCloseTo(125);
  });
});
