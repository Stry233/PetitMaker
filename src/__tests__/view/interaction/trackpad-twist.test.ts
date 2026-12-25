// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindTrackpadTwist, createCameraGestures, type GestureCamera } from '../../../view/interaction/camera-gestures';

/** A camera that records what was asked of it. */
function recordingCamera() {
  const asked = { pan: [0, 0], orbit: [0, 0], zoom: 1, steps: 0, twist: 0 };
  const camera: GestureCamera = {
    pan: (dx, dy) => { asked.pan[0]! += dx; asked.pan[1]! += dy; },
    zoomStep: (dir) => { asked.steps += dir; },
    zoomBy: (factor) => { asked.zoom *= factor; },
    orbit: (dx, dy) => { asked.orbit[0]! += dx; asked.orbit[1]! += dy; },
    orbitTwist: (rad) => { asked.twist += rad; },
    tilt: () => {},
  };
  return { camera, asked };
}

const RAD = Math.PI / 180;

describe("[UI-35] a trackpad's two fingers rotating, where the browser reports the gesture", () => {
  let unbind: (() => void) | null = null;
  afterEach(() => { unbind?.(); unbind = null; });

  /** Binds the twist on the window, as the map does, and returns what the camera is asked. */
  const bound = (reaches?: (e: Event) => boolean) => {
    const { camera, asked } = recordingCamera();
    unbind = bindTrackpadTwist(window, () => camera, reaches);
    return asked;
  };
  /** Raises one gesture event on the page; returns whether the page stopped the browser's own handling of it. */
  const gesture = (type: 'gesturestart' | 'gesturechange' | 'gestureend', rotation = 0, scale = 1): boolean => {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { rotation, scale });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  /** A finger on a touch screen, or a mouse button, going down or up. */
  const pointer = (type: 'pointerdown' | 'pointerup', pointerId: number, pointerType: 'touch' | 'mouse'): void => {
    document.body.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId, pointerType }));
  };

  it('turn the map with the fingers, clockwise for clockwise, from where they have turned six degrees', () => {
    const asked = bound();
    gesture('gesturestart');
    gesture('gesturechange', 4);
    expect(asked.twist).toBe(0);
    gesture('gesturechange', 26);
    gesture('gesturechange', 46);
    gesture('gestureend', 46);
    expect(asked.twist).toBeCloseTo(-40 * RAD, 9);
    gesture('gesturestart');
    gesture('gesturechange', -30);
    expect(asked.twist).toBeCloseTo((-40 + 24) * RAD, 9);
  });

  it('follow the fingers one for one once the map turns, back past where they began too', () => {
    const asked = bound();
    gesture('gesturestart');
    gesture('gesturechange', 30);
    expect(asked.twist).toBeCloseTo(-24 * RAD, 9);
    gesture('gesturechange', -30);
    expect(asked.twist).toBeCloseTo((-24 + 60) * RAD, 9);
  });

  it("leave a pinch whose fingers turn a little a pinch: the map does not turn, and the pinch stays the browser's", () => {
    const asked = bound();
    expect(gesture('gesturestart')).toBe(false);
    expect(gesture('gesturechange', 2, 1.3)).toBe(false);
    expect(gesture('gesturechange', -3, 1.8)).toBe(false);
    expect(gesture('gestureend', -3, 1.8)).toBe(false);
    expect(asked).toEqual({ pan: [0, 0], orbit: [0, 0], zoom: 1, steps: 0, twist: 0 });
  });

  it('start every gesture afresh', () => {
    const asked = bound();
    gesture('gesturestart'); gesture('gesturechange', 36); gesture('gestureend', 36);
    gesture('gesturestart'); gesture('gesturechange', 3); gesture('gestureend', 3);
    expect(asked.twist).toBeCloseTo(-30 * RAD, 9);
  });

  it('leave a gesture that does not reach the map alone', () => {
    const asked = bound(() => false);
    gesture('gesturestart');
    gesture('gesturechange', 60);
    expect(asked.twist).toBe(0);
  });

  it('stop under a window that opens during the gesture, and go on from where the fingers are once it has closed', () => {
    let open = false;
    const asked = bound(() => !open);
    gesture('gesturestart');
    gesture('gesturechange', 26);
    expect(asked.twist).toBeCloseTo(-20 * RAD, 9);
    open = true;
    gesture('gesturechange', 46);
    expect(asked.twist).toBeCloseTo(-20 * RAD, 9);
    open = false;
    gesture('gesturechange', 56);
    expect(asked.twist).toBeCloseTo(-30 * RAD, 9);
  });

  it('leave fingers on a touch screen to the touch gesture, and turn again once they have lifted', () => {
    const asked = bound();
    pointer('pointerdown', 1, 'touch');
    pointer('pointerdown', 2, 'touch');
    gesture('gesturestart');
    gesture('gesturechange', 40);
    pointer('pointerup', 1, 'touch');
    gesture('gesturechange', 50);
    pointer('pointerup', 2, 'touch');
    gesture('gesturechange', 60);
    gesture('gestureend', 60);
    expect(asked.twist).toBe(0);
    gesture('gesturestart');
    gesture('gesturechange', 40);
    expect(asked.twist).toBeCloseTo(-34 * RAD, 9);
  });

  it('turn with a mouse button held, which is no finger on a screen', () => {
    const asked = bound();
    pointer('pointerdown', 1, 'mouse');
    gesture('gesturestart');
    gesture('gesturechange', 40);
    pointer('pointerup', 1, 'mouse');
    expect(asked.twist).toBeCloseTo(-34 * RAD, 9);
  });
});

describe('[UI-13] wheel input over the map', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  type Sent = { deltaX?: number; deltaY?: number; deltaMode?: number; ctrlKey?: boolean; shiftKey?: boolean };
  /** Sends `events` 16 ms apart as one gesture and returns what the camera was asked. */
  function wheel(events: readonly Sent[]) {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const { camera, asked } = recordingCamera();
    const gestures = createCameraGestures({ camera: () => camera });
    for (const sent of events) {
      clock += 16;
      gestures.wheel({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, clientX: 300, clientY: 200, ...sent } as unknown as WheelEvent);
    }
    return asked;
  }
  const down = (amounts: readonly number[]): Sent[] => amounts.map((deltaY) => ({ deltaY }));
  const across = (amounts: readonly number[]): Sent[] => amounts.map((deltaX) => ({ deltaX }));

  /** What a page may receive: small amounts as a trackpad or a smooth wheel sends them, on one axis,
   *  on both and with Shift, whole notches in pixels and in lines, a Mac's notch, and a pinch. */
  const STREAMS: Record<string, Sent[]> = {
    'small amounts up and down': down([1, 2, 4, 7, 11, 16, 22, 16, 9, 4, 1]),
    'small amounts sideways': across([1, 2, 4, 7, 11, 16, 22, 16, 9, 4, 1]),
    'small amounts on both axes': [1, 2, 4, 7, 11, 16].map((d) => ({ deltaX: d / 2, deltaY: d })),
    'small amounts with Shift held': down([4, 7, 11]).map((e) => ({ ...e, shiftKey: true })),
    'a fast run that passes a notch in size': down([3, 9, 24, 51, 78, 100, 80, 40, 12, 3]),
    'fractional amounts': down([12.5, 12.5, 25, 37.5, 25, 12.5]),
    'notches of 100 px': down([100, 100]),
    'a notch sideways': across([100]),
    'lines': [{ deltaY: 3, deltaMode: 1 }, { deltaY: 3, deltaMode: 1 }],
    "a Mac's notch": down([4.000244140625, 4.000244140625]),
    'a pinch': down([-1.2, -2.6, -3.9]).map((e) => ({ ...e, ctrlKey: true })),
  };

  it.each(Object.keys(STREAMS))('never slides the map: %s', (name) => {
    const asked = wheel(STREAMS[name]!);
    expect(asked.pan).toEqual([0, 0]);
    expect(asked.zoom !== 1 || asked.steps !== 0 || asked.orbit[0] !== 0).toBe(true);
  });

  it('zooms smoothly for small amounts up and down and a step a notch, and turns the map sideways', () => {
    const slide = wheel(STREAMS['small amounts up and down']!);
    expect(slide.zoom).toBeLessThan(1);
    expect(slide).toMatchObject({ steps: 0, orbit: [0, 0] });
    expect(wheel(STREAMS['notches of 100 px']!)).toMatchObject({ steps: -2, zoom: 1, orbit: [0, 0] });
    expect(wheel(STREAMS['lines']!)).toMatchObject({ steps: -2, zoom: 1 });
    const sideways = wheel(STREAMS['small amounts sideways']!);
    expect(sideways.orbit[0]).toBe(93);
    expect(sideways).toMatchObject({ zoom: 1, steps: 0 });
  });
});
