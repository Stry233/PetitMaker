// @vitest-environment jsdom
/** The pictures of a job's place change in the window alone: a press on one never moves the map, which a press on a step does. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { createGridState } from '../../../../core/model/planet/template';
import { getMapTemplate } from '../../../../config/maps/index';
import type { ActiveView } from '../../../../tools/pointer/runtime';
import { setActiveView } from '../../../../view/active-view';
import type { SitePictures } from '../../../../agent/panel';
import { GESTURE_TIMING } from '../../../../platform/input/gesture-timing';
import { StepTokens } from '../../../../ui/agent/stage/Strip';
import { LiveSite, ResultSite } from '../../../../ui/agent/site/sites';
import { translateFor } from '../../../../i18n/context';
import { makeJob, renderWithI18n } from '../../../_support/agent-panel';
import { resetStore, setStoreState } from '../../../_support/store';

/** Screen px to a cell. */
const PX = 4;
const noop = () => {};

/** A flat view whose map origin is drawn at `left` px, with a camera that records where it is sent. */
function standView(left: number): ReturnType<typeof vi.fn> {
  const fitBox = vi.fn();
  setActiveView({
    projection: { cellToScreen: (x: number, y: number) => ({ x: left + x * PX, y: y * PX, scale: 1 }) },
    overlay: new Proxy({}, { get: () => noop }),
    camera: { fitBox },
  } as unknown as ActiveView);
  return fitBox;
}

/** The cells the job's one edit changed. */
const RECT = { x1: 20, y1: 12, x2: 39, y2: 25 };
const job = makeJob({
  ops: [{ callId: 'c1', name: 'build_road', status: 'ok', summary: '', isRead: false, changed: { origin: { x: 20, y: 12 }, width: 20, height: 14 }, footprint: { origin: { x: 20, y: 12 }, width: 20, height: 14 } }],
});

beforeEach(() => {
  resetStore();
  setStoreState({ gridState: createGridState(getMapTemplate(undefined)) });
});
afterEach(() => { setActiveView(null); });

const picture = () => screen.queryByRole('img', { name: translateFor('en', 'agent.site_away') });

/** A page that kept the place before the job. */
const KEPT: SitePictures = {
  before: () => ({ src: 'data:image/png;base64,before', cells: { x: 0, y: 0, width: 80, height: 40 } }),
  after: () => null, frame: () => null, landings: 0,
};

describe('the working site', () => {
  it('[ASST-61] shows no picture while the site is in the map\'s view', () => {
    standView(0);
    renderWithI18n(<LiveSite job={job} helpers={[]} working={[]} />);
    expect(picture()).toBeNull();
  });

  it('[ASST-61] shows its picture while the site is out of view, and a press on it leaves the map where it is', async () => {
    const fitBox = standView(-5000);
    renderWithI18n(<LiveSite job={job} helpers={[]} working={[]} />);
    const shown = screen.getByTestId('site-picture');
    await act(async () => { fireEvent.click(shown); await Promise.resolve(); });
    expect(fitBox).not.toHaveBeenCalled();
    // With nothing to show under a press it is a picture, not a control.
    expect(picture()).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the picture of a finished job', () => {
  it('[ASST-61] leaves the map where it is under a short press and under a hold', async () => {
    vi.useFakeTimers();
    try {
      const fitBox = standView(-5000);
      renderWithI18n(<ResultSite job={{ ...job, outcome: 'done' }} pictures={KEPT} />);
      const shown = screen.getByRole('button', { name: translateFor('en', 'agent.site_result_hold') });
      await act(async () => { fireEvent.click(shown); await Promise.resolve(); });
      fireEvent.keyDown(shown, { key: 'Enter' });
      act(() => { vi.advanceTimersByTime(GESTURE_TIMING.pc.holdMs + 1); });
      fireEvent.keyUp(shown, { key: 'Enter' });
      expect(fitBox).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});

describe('a step that names a place', () => {
  const step = () => screen.getByRole('button', { name: new RegExp(translateFor('en', 'agent.site_show')) });

  it('[ASST-61] sends the camera to its place on a press', async () => {
    const fitBox = standView(-5000);
    renderWithI18n(<StepTokens job={job} />);
    await act(async () => { fireEvent.click(step()); await Promise.resolve(); });
    expect(fitBox).toHaveBeenCalledTimes(1);
    expect(fitBox.mock.calls[0]![0]).toEqual({ x: RECT.x1, y: RECT.y1, w: RECT.x2 - RECT.x1 + 1, h: RECT.y2 - RECT.y1 + 1 });
  });

  it('[ASST-61] sends the camera to a one-cell change with its surroundings, the cell in their middle', async () => {
    const fitBox = standView(-5000);
    const tree = makeJob({ ops: [{ callId: 'c1', name: 'place_object', status: 'ok', summary: '', isRead: false, changed: { origin: { x: 30, y: 20 }, width: 1, height: 1 }, footprint: { origin: { x: 30, y: 20 }, width: 1, height: 1 } }] });
    renderWithI18n(<StepTokens job={tree} />);
    await act(async () => { fireEvent.click(step()); await Promise.resolve(); });
    const shown = fitBox.mock.calls[0]![0] as { x: number; y: number; w: number; h: number };
    // A box of one cell would be drawn at the closest zoom the map has.
    expect(Math.min(shown.w, shown.h)).toBeGreaterThanOrEqual(10);
    expect(Math.abs(shown.x + shown.w / 2 - 30.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(shown.y + shown.h / 2 - 20.5)).toBeLessThanOrEqual(1);
  });
});
