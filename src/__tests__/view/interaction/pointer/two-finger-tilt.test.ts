import { describe, expect, it } from 'vitest';
import { createCameraGestures, type GestureCamera } from '../../../../view/interaction/camera-gestures';
import { TouchGesture } from '../../../../view/interaction/pointer/touch-gesture';

/** A camera that records what the fingers asked of it; `tilts` says whether it has a tilt. */
function recordingCamera(tilts: boolean) {
  const asked = { pan: [0, 0], orbit: [0, 0], zoom: 1, twist: 0 };
  const camera: GestureCamera = {
    pan: (dx, dy) => { asked.pan[0]! += dx; asked.pan[1]! += dy; },
    zoomStep: () => {},
    zoomBy: (factor) => { asked.zoom *= factor; },
    orbit: (dx, dy) => { asked.orbit[0]! += dx; asked.orbit[1]! += dy; },
    orbitTwist: (rad) => { asked.twist += rad; },
    ...(tilts ? { tilt: () => {} } : {}),
  };
  return { camera, asked };
}

let stamp = 0;
const finger = (id: number, x: number, y: number) =>
  ({ pointerType: 'touch', pointerId: id, clientX: x, clientY: y, timeStamp: (stamp += 16), button: 0, preventDefault: () => {} }) as unknown as PointerEvent;

type Point = [number, number];

/** Two fingers land at `a` and `b` and, without lifting, travel each of `legs` in turn, in ten even steps a leg. */
function twoFingers(tilts: boolean, a: Point, b: Point, ...legs: Array<{ a: Point; b: Point }>) {
  const { camera, asked } = recordingCamera(tilts);
  const touch = new TouchGesture(createCameraGestures({ camera: () => camera }));
  touch.down(finger(1, ...a), () => {});
  touch.down(finger(2, ...b), () => {});
  let from = { a, b };
  for (const leg of legs) {
    const at = (p: Point, d: Point, share: number): Point => [p[0] + d[0] * share, p[1] + d[1] * share];
    for (let k = 1; k <= 10; k++) {
      touch.move(finger(1, ...at(from.a, leg.a, k / 10)), false);
      touch.move(finger(2, ...at(from.b, leg.b, k / 10)), false);
    }
    from = { a: at(from.a, leg.a, 1), b: at(from.b, leg.b, 1) };
  }
  touch.up(finger(1, 0, 0));
  touch.up(finger(2, 0, 0));
  return asked;
}

describe('[UI-124] two fingers on a view that tilts', () => {
  it('tilt it when they slide up or down together side by side, as a right drag of the same travel does', () => {
    const asked = twoFingers(true, [100, 300], [200, 300], { a: [0, -60], b: [0, -60] });
    expect(asked.orbit[0]).toBe(0);
    expect(asked.orbit[1]).toBeCloseTo(-60, 5);
    expect(asked.pan).toEqual([0, 0]);
  });

  it('pan as before where the view has no tilt', () => {
    const asked = twoFingers(false, [100, 300], [200, 300], { a: [0, -60], b: [0, -60] });
    expect(asked.orbit).toEqual([0, 0]);
    expect(asked.pan[1]).toBeCloseTo(60, 5);
  });

  it('zoom, not tilt, when they spread apart', () => {
    const asked = twoFingers(true, [100, 300], [200, 300], { a: [-40, -10], b: [40, -10] });
    expect(asked.orbit).toEqual([0, 0]);
    expect(asked.zoom).toBeGreaterThan(1.5);
  });

  it('pan, not tilt, when they slide sideways or lie one above the other', () => {
    const sideways = twoFingers(true, [100, 300], [200, 300], { a: [60, 0], b: [60, 0] });
    expect(sideways.orbit).toEqual([0, 0]);
    expect(sideways.pan[0]).toBeCloseTo(-60, 5);
    const stacked = twoFingers(true, [150, 250], [150, 350], { a: [0, -60], b: [0, -60] });
    expect(stacked.orbit).toEqual([0, 0]);
    expect(stacked.pan[1]).toBeCloseTo(60, 5);
  });

  it('keep the reading the touch began with until they lift', () => {
    const tilted = twoFingers(true, [100, 300], [200, 300], { a: [0, -60], b: [0, -60] }, { a: [60, 0], b: [60, 0] });
    expect(tilted.orbit[1]).toBeCloseTo(-60, 5);
    expect(tilted.pan).toEqual([0, 0]);
    const panned = twoFingers(true, [100, 300], [200, 300], { a: [60, 0], b: [60, 0] }, { a: [0, -60], b: [0, -60] });
    expect(panned.orbit).toEqual([0, 0]);
    expect(panned.pan[0]).toBeCloseTo(-60, 5);
    expect(panned.pan[1]).toBeCloseTo(60, 5);
  });
});
