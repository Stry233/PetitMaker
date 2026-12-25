import { zoomedRectsAreVisual } from '../../platform/device/browser-env';
import { toLayoutRect } from '../../platform/device/viewport/viewport-space';
/**
 * Element rects in screen pixels under CSS `zoom`. Chromium before 128 reports a zoomed subtree's
 * rects in that subtree's own CSS pixels; standardized engines report screen pixels. The engine's
 * probe decides which reading it gives, an element whose rect matches its own layout box under zoom
 * overrides that verdict for itself, and legacy readings are scaled back up.
 */

export interface VisualRect {
  x: number;
  y: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * The element's own CSS `zoom`, 1 where it sets none. The root counts as 1: the app never zooms it, and
 * older Android Chromium builds (vivo's browser on Chromium 87) report the screen's pixel ratio as the
 * root's computed zoom. An engine that computes no zoom (jsdom) falls back to the inline one.
 */
export function ownZoom(el: Element): number {
  if (el === el.ownerDocument.documentElement) return 1;
  const value = getComputedStyle(el).zoom || (el as HTMLElement).style?.zoom || '';
  const factor = value.endsWith('%') ? parseFloat(value) / 100 : parseFloat(value);
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

/** The product of the element's own and every ancestor's `zoom`, and whether any of them is transformed. */
function zoomChain(el: Element): { zoom: number; transformed: boolean } {
  let zoom = 1;
  let transformed = false;
  for (let node: Element | null = el; node; node = node.parentElement) {
    zoom *= ownZoom(node);
    const transform = getComputedStyle(node).transform;
    if (transform && transform !== 'none') transformed = true;
  }
  return { zoom, transformed };
}

/** The product of the element's own and every ancestor's computed `zoom`. */
export function effectiveZoom(el: Element): number {
  return zoomChain(el).zoom;
}

/** A rect the width of the element's own layout box, under a zoom and free of transforms, can only be
 *  a reading in the element's pixels: the engine's convention is then known for this element itself.
 *  Only where the zoom moves the box's width by more than a px, since otherwise both conventions read
 *  alike within the match's own tolerance. `chain` is the element's `zoomChain`, read when needed. */
function ownPixelReading(el: Element, r: DOMRect, chain: () => { zoom: number; transformed: boolean }): number | null {
  if (!(el instanceof HTMLElement) || el.offsetWidth === 0 || Math.abs(r.width - el.offsetWidth) > 1) return null;
  const { zoom, transformed } = chain();
  return !transformed && Math.abs(el.offsetWidth * (zoom - 1)) > 1 ? zoom : null;
}

/** The nearest element around a range, which carries the zoom the range is measured under. */
function rangeContext(range: Range): Element | null {
  const node = range.commonAncestorContainer;
  return node instanceof Element ? node : node.parentElement;
}

/** The element's or range's rect in screen pixels on every engine. */
function physicalVisualRect(target: Element | Range): VisualRect {
  const r = target.getBoundingClientRect();
  const context = target instanceof Element ? target : rangeContext(target);
  // The zoom chain is walked at most once a call.
  let read: { zoom: number; transformed: boolean } | null = null;
  const chain = () => (read ??= context ? zoomChain(context) : { zoom: 1, transformed: false });
  const own = target instanceof Element ? ownPixelReading(target, r, chain) : null;
  if (own === null && zoomedRectsAreVisual()) return r;
  const z = own ?? chain().zoom;
  if (z === 1) return r;
  return {
    x: r.left * z,
    y: r.top * z,
    left: r.left * z,
    top: r.top * z,
    right: r.right * z,
    bottom: r.bottom * z,
    width: r.width * z,
    height: r.height * z,
  };
}

/** Visual measurements expressed in the editor’s presentation space. */
export function visualRect(target: Element | Range): VisualRect {
  return toLayoutRect(physicalVisualRect(target));
}

/** An element's laid-out height in its own CSS px, unrounded and free of transforms. `offsetHeight` and
 *  `scrollHeight` round to whole px, and under CSS zoom WebKit rounds `offsetHeight` in screen px and
 *  scales it back, so a size taken as a difference of them shifts by a px as its parts resize. */
export function laidOutHeight(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).height) || 0;
}
