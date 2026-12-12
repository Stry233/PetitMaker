import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STAGED_CAUSE } from '../../../../core/commands/events';
import { __resetMotionState, setReducedMotion } from '../../../../platform/channels/motion-state';
import { animConfig } from '../../../../view/shared/motion/anim-config';
import { StagedArrival } from '../../../../view/shared/motion/staged-arrival';

describe('work that lands at once arrives on screen in order', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); __resetMotionState(); });

  /** A burst of `count` staged changes, and the order they were shown in. */
  function burst(arrival: StagedArrival, count: number): number[] {
    const shown: number[] = [];
    for (let n = 0; n < count; n++) arrival.show(STAGED_CAUSE, () => { shown.push(n); });
    return shown;
  }

  it('shows the first change at once and the rest one after another, in the order they were made', () => {
    const shown = burst(new StagedArrival(), 4);
    expect(shown).toEqual([0]);
    vi.advanceTimersByTime(animConfig.stagedArrival.gapMs);
    expect(shown).toEqual([0, 1]);
    vi.advanceTimersByTime(animConfig.stagedArrival.gapMs * 3);
    expect(shown).toEqual([0, 1, 2, 3]);
  });

  it('has a burst of any size whole on screen within the cap', () => {
    const shown = burst(new StagedArrival(), 2000);
    vi.advanceTimersByTime(animConfig.stagedArrival.capMs + animConfig.stagedArrival.gapMs);
    expect(shown).toHaveLength(2000);
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
  });

  it('shows a change of any other cause only after everything that waits', () => {
    const arrival = new StagedArrival();
    const shown: string[] = [];
    for (const name of ['a', 'b', 'c']) arrival.show(STAGED_CAUSE, () => { shown.push(name); });
    arrival.show(undefined, (staged) => { shown.push(staged ? 'staged' : 'by hand'); });
    expect(shown).toEqual(['a', 'b', 'c', 'by hand']);
    vi.runAllTimers();
    expect(shown).toHaveLength(4);
  });

  it('lands what waits when asked, as a capture asks', () => {
    const arrival = new StagedArrival();
    const shown = burst(arrival, 5);
    arrival.land();
    expect(shown).toEqual([0, 1, 2, 3, 4]);
  });

  it('never shows what a new map dropped', () => {
    const arrival = new StagedArrival();
    const shown = burst(arrival, 5);
    arrival.drop();
    vi.runAllTimers();
    expect(shown).toEqual([0]);
  });

  it('holds nothing back under reduced motion', () => {
    setReducedMotion(true);
    expect(burst(new StagedArrival(), 3)).toEqual([0, 1, 2]);
  });
});
