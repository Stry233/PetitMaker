import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { placeFloating, FLOATING_MARGIN } from '../../../ui/primitives/surface/floating-position';
import { arrowFoot, arrowInset, calloutArrow, maxLean } from '../../../ui/primitives/callout/callout-shape';
import { placeFittedCard } from '../../../ui/chrome/on-map/selection-card-layout';

/** A repeatable stream of numbers in [0, 1). */
function stream(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const EPS = 1e-6;

/** The arrow drawn on an edge `length` long aimed at `at`: its base on the straight part, its tip
 *  leaning no further than its round shape holds, and toward the target, never away. */
function expectArrowHolds(length: number, radius: number, arrow: ReturnType<typeof calloutArrow>, at: number): void {
  const inset = arrowInset(radius, arrow);
  const { base, lean } = arrowFoot(length, radius, arrow, at);
  expect(base).toBeGreaterThanOrEqual(inset - EPS);
  expect(base).toBeLessThanOrEqual(length - inset + EPS);
  expect(Math.abs(lean)).toBeLessThanOrEqual(maxLean(arrow) + EPS);
  expect(maxLean(arrow)).toBeLessThanOrEqual(arrow.half);
  // The tip leans toward the target, never away from it.
  expect(Math.abs(at - (base + lean))).toBeLessThanOrEqual(Math.abs(at - base) + EPS);
}

describe('arrowed bubbles', () => {
  spec('UI-90', 'a floating bubble stays in the window with its arrow on its straight edge, aimed at its control', () => {
    const next = stream(7);
    const arrow = calloutArrow(0.62);
    const radius = 12;
    for (let i = 0; i < 400; i++) {
      const zoom = 0.8 + next() * 1.2;
      const viewport = { width: 320 + next() * 1200, height: 600 };
      const width = 2 * arrowInset(radius, arrow) + next() * 160;
      const left = -20 + next() * (viewport.width + 40);
      const anchor = { left, right: left + 32 * zoom, width: 32 * zoom, top: 300, bottom: 340 };
      const align = (['start', 'center', 'end'] as const)[Math.floor(next() * 3)]!;
      const p = placeFloating({ anchor, width, height: 30, zoom, viewport, gap: 8, align, arrow: { inset: arrowInset(radius, arrow) } });
      const boxLeft = Number(p.box.left) * zoom, drawn = Number(p.box.width) * zoom;
      expect(boxLeft).toBeGreaterThanOrEqual(FLOATING_MARGIN - EPS);
      expect(boxLeft + drawn).toBeLessThanOrEqual(viewport.width - FLOATING_MARGIN + EPS);
      const w = Number(p.box.width);
      expectArrowHolds(w, radius, arrow, p.aim);
      // Where the window leaves the bubble room, the tip lands on the control's centre.
      const centre = (anchor.left + anchor.right) / 2;
      const inset = arrowInset(radius, arrow) * zoom;
      if (centre - inset - FLOATING_MARGIN > drawn && centre + inset + FLOATING_MARGIN < viewport.width - drawn) {
        const { base, lean } = arrowFoot(w, radius, arrow, p.aim);
        expect(lean).toBeCloseTo(0, 6);
        expect(boxLeft + base * zoom).toBeCloseTo(centre, 6);
      }
    }
  });

  spec('UI-90', 'a bubble aligned to its control\'s end moves so its arrow clears the corner', () => {
    const arrow = calloutArrow();
    const radius = 20;
    // A 40 px control, the bubble right-aligned under it: its centre falls 20 px from the bubble's end.
    const anchor = { left: 600, right: 640, width: 40, top: 20, bottom: 60 };
    const p = placeFloating({ anchor, width: 300, height: 60, zoom: 1, viewport: { width: 1280, height: 800 }, align: 'end', arrow: { inset: arrowInset(radius, arrow) } });
    const { base, lean } = arrowFoot(300, radius, arrow, p.aim);
    expect(300 - base).toBe(arrowInset(radius, arrow));
    expect(lean).toBe(0);
    expect(Number(p.box.left) + base).toBe(620);
  });

  spec('UI-90', 'the selection card keeps its arrow on its straight edge above or below, and on its round end beside', () => {
    const next = stream(11);
    const arrow = calloutArrow();
    const row = 48;
    const viewport = { width: 1280, height: 800 };
    const areaAt = () => ({ left: 0, top: 0, right: viewport.width, bottom: viewport.height });
    for (let i = 0; i < 300; i++) {
      const bounds = { x: -30 + next() * (viewport.width + 30), y: next() * viewport.height, w: 10 + next() * 60, h: 10 + next() * 60 };
      const out = placeFittedCard(bounds, { title: 120, others: 180 }, { h: row, body: 0 }, viewport,
        { areaAt, titleMin: 48, titleMax: 220, arrow: { lean: maxLean(arrow), inset: arrowInset(row / 2, arrow) } });
      const p = out.placement;
      if (!p.visible) continue;
      const { w } = out.size;
      expect(p.left).toBeGreaterThanOrEqual(8 - EPS);
      expect(p.left + w).toBeLessThanOrEqual(viewport.width - 8 + EPS);
      if (p.side === 'above' || p.side === 'below') {
        expectArrowHolds(w, row / 2, arrow, p.tail.x - p.left);
      } else {
        // A closed card's end is a half circle: the base stands on its middle, the tip leans to the selection.
        const { base, lean } = arrowFoot(row, row / 2, arrow, p.tail.y - p.top);
        expect(base).toBe(row / 2);
        expect(Math.abs(lean)).toBeLessThanOrEqual(maxLean(arrow));
        const tip = p.top + base + lean;
        expect(tip).toBeGreaterThanOrEqual(Math.max(0, bounds.y) - EPS);
        expect(tip).toBeLessThanOrEqual(Math.min(viewport.height, bounds.y + bounds.h) + EPS);
      }
    }
  });
});
