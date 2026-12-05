// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { InputModeTracker, initialInputMode, readInputEnv, watchInputMode, type InputMode } from '../../../platform/device/input-mode';

describe('input mode tracker', () => {
  spec('UI-26', 'a touch pointerdown switches a PC tracker to touch', () => {
    const t = new InputModeTracker('pc');
    expect(t.feed({ kind: 'pointerdown', pointerType: 'touch' }, 1)).toBe('pc');
    expect(t.feed({ kind: 'pointerup', pointersDown: 0 }, 0)).toBe('touch');
  });

  spec('UI-26', 'a pen counts as touch, a mouse, a wheel and a shortcut key as pc', () => {
    const t = new InputModeTracker('pc');
    t.feed({ kind: 'pointerdown', pointerType: 'pen' }, 1);
    expect(t.feed({ kind: 'pointerup', pointersDown: 0 }, 0)).toBe('touch');
    t.feed({ kind: 'pointerdown', pointerType: 'mouse' }, 1);
    expect(t.feed({ kind: 'pointerup', pointersDown: 0 }, 0)).toBe('pc');
    t.feed({ kind: 'pointerdown', pointerType: 'touch' }, 1);
    t.feed({ kind: 'pointerup', pointersDown: 0 }, 0);
    expect(t.feed({ kind: 'wheel' }, 0)).toBe('pc');
    t.feed({ kind: 'pointerdown', pointerType: 'touch' }, 1);
    t.feed({ kind: 'pointerup', pointersDown: 0 }, 0);
    expect(t.feed({ kind: 'key', key: 'v', inTextField: false }, 0)).toBe('pc');
  });

  spec('UI-26', 'modifier keys, typing in a field and compatibility mouse moves change nothing', () => {
    const t = new InputModeTracker('touch');
    expect(t.feed({ kind: 'key', key: 'Shift', inTextField: false }, 0)).toBe('touch');
    expect(t.feed({ kind: 'key', key: 'a', inTextField: true }, 0)).toBe('touch');
    expect(t.feed({ kind: 'mousemove', fromTouch: true }, 0)).toBe('touch');
    expect(t.feed({ kind: 'mousemove', fromTouch: false }, 0)).toBe('pc');
  });

  spec('UI-27', 'a touch during a mouse drag waits until both pointers lift', () => {
    const t = new InputModeTracker('pc');
    t.feed({ kind: 'pointerdown', pointerType: 'mouse' }, 1);
    expect(t.feed({ kind: 'pointerdown', pointerType: 'touch' }, 2)).toBe('pc');
    expect(t.feed({ kind: 'pointerup', pointersDown: 1 }, 1)).toBe('pc');
    expect(t.feed({ kind: 'pointerup', pointersDown: 0 }, 0)).toBe('touch');
  });

  /** A page whose media queries answer as `answers` has them and whose screen takes `touchPoints`. */
  const device = (answers: Record<string, boolean>, touchPoints: number) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: answers[query] ?? false }));
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: touchPoints });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
  });

  spec('UI-26', 'starts in touch on a phone whose browser also reports a fine pointer', () => {
    // UC, Quark and vivo's browser on a Galaxy S25 answer so: a fine pointer and hover are reported
    // beside the touch screen, which is the primary pointer.
    device({ '(any-pointer: fine)': true, '(any-pointer: coarse)': true, '(pointer: coarse)': true, '(hover: hover)': true, '(any-hover: hover)': true }, 5);
    expect(initialInputMode(readInputEnv())).toBe('touch');
  });

  spec('UI-26', 'starts in PC mode where the primary pointer is fine, a touch screen beside it included', () => {
    device({ '(any-pointer: fine)': true, '(any-pointer: coarse)': true, '(pointer: fine)': true, '(hover: hover)': true }, 10);
    expect(initialInputMode(readInputEnv())).toBe('pc');
    device({ '(pointer: coarse)': true, '(any-pointer: coarse)': true }, 0);
    expect(initialInputMode(readInputEnv())).toBe('pc');
  });

  spec('UI-26', 'starts in touch on a phone that reports only its touch screen', () => {
    device({ '(any-pointer: coarse)': true, '(pointer: coarse)': true }, 5);
    expect(initialInputMode(readInputEnv())).toBe('touch');
  });

  it('watching without a window is a no-op', () => {
    vi.stubGlobal('window', undefined);
    try {
      expect(() => watchInputMode(() => {}, 'pc')()).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function pointer(type: string, pointerType: string, pointerId = 1): void {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, { pointerType, pointerId });
  window.dispatchEvent(e);
}

describe('watchInputMode', () => {
  let modes: InputMode[];
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    modes = [];
    stop = watchInputMode((m) => modes.push(m), 'pc');
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  /** The click a release dispatches, run to the end of its dispatch. */
  const click = () => {
    window.dispatchEvent(new Event('click'));
    vi.advanceTimersByTime(0);
  };

  it('[UI-26] a touch pointerdown and pointerup switches to touch once the release\'s click is dispatched', () => {
    pointer('pointerdown', 'touch');
    expect(modes).toEqual([]);
    pointer('pointerup', 'touch');
    expect(modes).toEqual([]);
    click();
    expect(modes).toEqual(['touch']);
  });

  it('[UI-27] a release that dispatches no click switches after a short wait', () => {
    pointer('pointerdown', 'touch');
    pointer('pointerup', 'touch');
    vi.advanceTimersByTime(299);
    expect(modes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(modes).toEqual(['touch']);
  });

  it('[UI-27] a new press during the wait holds the switch until it lifts', () => {
    pointer('pointerdown', 'touch');
    pointer('pointerup', 'touch');
    pointer('pointerdown', 'touch', 2);
    vi.advanceTimersByTime(1000);
    expect(modes).toEqual([]);
    pointer('pointerup', 'touch', 2);
    click();
    expect(modes).toEqual(['touch']);
  });

  it('[UI-26] a hovering pen stays touch', () => {
    pointer('pointerdown', 'pen');
    pointer('pointerup', 'pen');
    click();
    pointer('pointermove', 'pen');
    window.dispatchEvent(new Event('mousemove'));
    expect(modes).toEqual(['touch']);
  });

  it('[UI-27] a pointer lost to a blur does not block the pending switch', () => {
    pointer('pointerdown', 'touch', 7);
    window.dispatchEvent(new Event('blur'));
    expect(modes).toEqual(['touch']);
  });
});
