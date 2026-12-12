// @vitest-environment jsdom
/** A finished job's picture: a key held down on it shows the place before the job from the first moment, in the picture alone. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { translateFor } from '../../../../i18n/context';
import { GESTURE_TIMING } from '../../../../platform/input/gesture-timing';
import { SitePicture } from '../../../../ui/agent/site/SitePicture';
import { renderWithI18n } from '../../../_support/agent-panel';

const FRAME = { x: 0, y: 0, width: 32, height: 16 };
const AFTER = { src: 'data:image/png;base64,after', cells: FRAME };
const BEFORE = { src: 'data:image/png;base64,before', cells: FRAME };

const BUILT = translateFor('en', 'agent.site_result_hold');
const EARLIER = translateFor('en', 'agent.site_before');

function stand(): HTMLElement {
  renderWithI18n(<SitePicture mode="result" frame={FRAME} picture={AFTER} before={BEFORE} />);
  return screen.getByRole('button', { name: BUILT });
}

describe('the picture of a finished job, from the keyboard', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  for (const key of [' ', 'Enter']) {
    it(`[ASST-61] says it shows the place before while ${key === ' ' ? 'Space' : key} is held, and the result again when the key is let go`, () => {
      const picture = stand();
      fireEvent.keyDown(picture, { key });
      // The place before shows from the moment the key goes down.
      expect(screen.queryByText(EARLIER)).not.toBeNull();
      expect(screen.queryByText(BUILT)).toBeNull();
      act(() => { vi.advanceTimersByTime(GESTURE_TIMING.pc.holdMs + 1); });
      expect(screen.queryByText(EARLIER)).not.toBeNull();
      fireEvent.keyUp(picture, { key });
      expect(screen.queryByText(BUILT)).not.toBeNull();
      expect(screen.queryByText(EARLIER)).toBeNull();
    });
  }

  it('[ASST-61] is a picture and no control where no place before the job is kept', () => {
    renderWithI18n(<SitePicture mode="result" frame={FRAME} picture={AFTER} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('img', { name: translateFor('en', 'agent.site_result') })).not.toBeNull();
  });
});
