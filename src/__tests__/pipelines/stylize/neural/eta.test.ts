/** What the card for an on-device take shows, from the run's steps and the page's measured times. */
import { describe, expect, it } from 'vitest';
import { NeuralTake, NeuralTimes, type NeuralStep } from '../../../../pipelines/stylize';
import { readNeuralWait, type NeuralWait } from '../../../../pipelines/stylize/facts';

const FRAME = { step: 'frame', aspectId: '4:3', pixels: 1536 * 1152 } as const;
const CALIBRATION = { ms: 150, pixels: 256 * 256 };

/** Plays `steps` into a take started at 0, each heard at its time, and returns what the card showed. */
function walk(take: NeuralTake, steps: readonly [at: number, step: NeuralStep][]): (NeuralWait | null)[] {
  return steps.map(([at, step]) => take.hear(step, at));
}

/** A first take on a page that has drawn nothing: fetched, loaded and calibrated, landing at `landAt`. */
function firstTake(times: NeuralTimes, landAt: number): NeuralTake {
  const take = new NeuralTake(times, 'watercolor', 0);
  walk(take, [
    [100, { ...FRAME, standing: false }],
    [120, { step: 'download', loaded: 0, total: 1800 }],
    [900, { step: 'download', loaded: 1800, total: 1800 }],
    [910, { step: 'load' }],
    [2500, { step: 'draw', backend: 'wasm', calibration: CALIBRATION }],
  ]);
  take.landed(landAt);
  return take;
}

describe('the page\'s measured times', () => {
  it('estimates a draw from the calibration until a take is measured, then from the aspect\'s takes', () => {
    const times = new NeuralTimes();
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBeNull();
    times.calibrated('wasm', 'watercolor', CALIBRATION.ms, CALIBRATION.pixels);
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBeCloseTo(150 * 27);
    times.took('wasm', 'watercolor', '4:3', FRAME.pixels, 4000);
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBe(4000);
    // Another aspect reads the rate the take refined.
    expect(times.estimate('wasm', 'watercolor', '1:1', 1536 * 1536)).toBeCloseTo(4000 * (1536 / 1152));
  });

  it('reads the median of an aspect\'s last five takes', () => {
    const times = new NeuralTimes();
    for (const ms of [9000, 4100, 4300, 4200, 4400, 4000]) times.took('wasm', 'watercolor', '4:3', FRAME.pixels, ms);
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBe(4200);
  });

  it('keeps each backend and style apart', () => {
    const times = new NeuralTimes();
    times.took('webgpu', 'watercolor', '4:3', FRAME.pixels, 800);
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBeNull();
    expect(times.estimate('webgpu', 'inkwash', '4:3', FRAME.pixels)).toBeNull();
    expect(times.backendOf('watercolor')).toBe('webgpu');
    expect(times.backendOf('inkwash')).toBeNull();
  });
});

describe('an on-device take\'s steps', () => {
  it('[UI-75] walks a first take through downloading, loading and drawing against its calibration', () => {
    const times = new NeuralTimes();
    const take = new NeuralTake(times, 'watercolor', 0);
    expect(take.calibrate).toBe(true);
    const shown = walk(take, [
      [100, { ...FRAME, standing: false }],
      [120, { step: 'download', loaded: 0, total: 1800 }],
      [900, { step: 'download', loaded: 1800, total: 1800 }],
      [910, { step: 'load' }],
      [2500, { step: 'draw', backend: 'wasm', calibration: CALIBRATION }],
    ]);
    expect(shown).toEqual([
      null,
      { step: 'download', loaded: 0, total: 1800 },
      { step: 'download', loaded: 1800, total: 1800 },
      { step: 'load' },
      { step: 'draw', since: 2500, estimateMs: 150 * 27 },
    ]);
    take.landed(7100);
    // The first take's time replaces the calibration's guess.
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBe(4600);
  });

  it('[UI-75] draws a later take on a standing session from its start, against the time measured', () => {
    const times = new NeuralTimes();
    firstTake(times, 6700);
    const take = new NeuralTake(times, 'watercolor', 10_000);
    expect(take.calibrate).toBe(false);
    const shown = walk(take, [
      [10_150, { ...FRAME, standing: true }],
      [10_160, { step: 'draw', backend: 'wasm' }],
    ]);
    expect(shown).toEqual([{ step: 'draw', since: 10_000, estimateMs: 4200 }, { step: 'draw', since: 10_000, estimateMs: 4200 }]);
    take.landed(14_300);
    expect(times.estimate('wasm', 'watercolor', '4:3', FRAME.pixels)).toBe(4250);
  });

  it('walks the real steps again where the worker has to open the style anew', () => {
    const times = new NeuralTimes();
    firstTake(times, 6700);
    const take = new NeuralTake(times, 'watercolor', 20_000);
    const shown = walk(take, [
      [20_150, { ...FRAME, standing: false }],
      [20_160, { step: 'download', loaded: 1800, total: 1800 }],
      [20_170, { step: 'load' }],
      [21_000, { step: 'draw', backend: 'wasm' }],
    ]);
    expect(shown.map((w) => w?.step ?? null)).toEqual([null, 'download', 'load', 'draw']);
    expect(shown[3]).toEqual({ step: 'draw', since: 21_000, estimateMs: 4200 });
  });

  it('records nothing for a take that never reached its draw', () => {
    const times = new NeuralTimes();
    const take = new NeuralTake(times, 'watercolor', 0);
    walk(take, [[100, { ...FRAME, standing: false }], [120, { step: 'download', loaded: 0, total: null }]]);
    take.landed(5000);
    expect(times.backendOf('watercolor')).toBeNull();
  });
});

describe('what the card reads', () => {
  const draw = (estimateMs: number | null): NeuralWait => ({ step: 'draw', since: 1000, estimateMs });

  it('[UI-75] fills the ring by the bytes fetched, and shows the spinner where their total is unknown', () => {
    expect(readNeuralWait({ step: 'download', loaded: 450, total: 1800 }, 0)).toBe(0.25);
    expect(readNeuralWait({ step: 'download', loaded: 450, total: null }, 0)).toBeNull();
    expect(readNeuralWait({ step: 'load' }, 0)).toBeNull();
  });

  it('[UI-75] never fills a timed ring before the picture lands, and shows the spinner once the draw runs well past its time', () => {
    expect(readNeuralWait(draw(4000), 3000)).toBe(0.95 * 0.5);
    expect(readNeuralWait(draw(4000), 5000)).toBe(0.95);
    expect(readNeuralWait(draw(4000), 6000)).toBe(0.95);
    expect(readNeuralWait(draw(4000), 6001)).toBeNull();
  });

  it('[UI-75] shows only the spinner for a draw nothing on the page has measured', () => {
    expect(readNeuralWait(draw(null), 3000)).toBeNull();
  });

  it('moves a timed ring in whole seconds under reduced motion', () => {
    expect(readNeuralWait(draw(4000), 2999, true)).toBeCloseTo(0.95 * 0.25);
    expect(readNeuralWait(draw(4000), 3000, true)).toBeCloseTo(0.95 * 0.5);
  });
});
