/** The scale under the upright dock: how deep the dock stands divides the window and re-sizes nothing. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { NO_DOCK, uiScaleOf, type ScaleView } from '../../../ui/design/scale-model';
import { planFrame } from '../../../ui/shell/frame-plan';
import { ARRANGEMENT_ROOM, BOTTOM_DOCK, frameRoomAt, frameZoomAt } from '../../../ui/shell/dock/panel-frame';

/** Upright windows in css px: a desktop browser pulled taller than wide, a tablet and two phones. */
const UPRIGHT = [
  { vw: 700, vh: 1100, touch: false, uiZoom: 1 },
  { vw: 700, vh: 1100, touch: false, uiZoom: 1.25 },
  { vw: 900, vh: 1000, touch: false, uiZoom: 1 },
  { vw: 820, vh: 1180, touch: true, uiZoom: 1.1 },
  { vw: 390, vh: 844, touch: true, uiZoom: 1.1 },
  { vw: 360, vh: 740, touch: true, uiZoom: 1.1 },
] as const;

/** Depths a held seam passes through, from the dock's handle alone to its most. */
const DEPTHS = [0.03, BOTTOM_DOCK.close, 0.25, BOTTOM_DOCK.least, 0.5, BOTTOM_DOCK.rest, BOTTOM_DOCK.most];

describe('the scale under the upright dock', () => {
  spec('UI-32', 'draws the frame and the panel at one size at every depth of the dock', () => {
    for (const { vw, vh, touch, uiZoom } of UPRIGHT) {
      const closed = frameZoomAt(0, vw, vh, uiZoom, { touch, upright: true });
      for (const depth of DEPTHS) {
        expect(frameZoomAt(1, vw, vh, uiZoom, { touch, upright: true, depth }), `${vw}x${vh} at depth ${depth}`).toBe(closed);
      }
    }
  });

  spec('UI-32', 'keeps the frame its width and gives it the height above the dock', () => {
    for (const { vw, vh, touch, uiZoom } of UPRIGHT) {
      const open = frameRoomAt(0, vw, vh, uiZoom, { touch, upright: true });
      for (const depth of DEPTHS) {
        const room = frameRoomAt(1, vw, vh, uiZoom, { touch, upright: true, depth });
        expect(room.width, `${vw}x${vh} at depth ${depth}`).toBe(open.width);
        expect(room.height).toBeCloseTo(open.height * (1 - depth), 6);
      }
    }
  });

  spec('UI-32', 'draws windows and notices at one size at every depth of the dock', () => {
    for (const { vw, vh, touch, uiZoom } of UPRIGHT) {
      const view: ScaleView = { vw, vh, dock: NO_DOCK, touch, upright: true, uiZoom, room: touch ? ARRANGEMENT_ROOM : null };
      for (const depth of DEPTHS) {
        expect(uiScaleOf({ ...view, dock: { axis: 'y', size: depth * vh } }), `${vw}x${vh} at depth ${depth}`).toBe(uiScaleOf(view));
      }
    }
  });

  spec('UI-32', 'steps the view controls aside where the dock leaves the frame only its least height', () => {
    for (const inputMode of ['pc', 'touch'] as const) {
      const opts = { open: false, plateDepth: 0, shape: 'portrait', inputMode } as const;
      const roomy = planFrame(560, 900, opts);
      expect(roomy.rail.kitRows, inputMode).toBeUndefined();
      expect(planFrame(560, roomy.leastHeight, opts).rail.kitRows, inputMode).toBe(0);
    }
  });

  spec('UI-32', 'still fits the frame and a side dock into a wide window at one factor', () => {
    const [vw, vh] = [1280, 800];
    const beside = frameZoomAt(1, vw, vh, 1);
    expect(beside).toBeLessThan(frameZoomAt(0, vw, vh, 1));
    expect(frameZoomAt(0.5, vw, vh, 1)).toBeGreaterThan(beside);
  });
});
