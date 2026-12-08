// @vitest-environment jsdom
/**
 * The upright object panel's handle, driven through the real panel by a finger: where the panel rests
 * once the handle is let go slowly, thrown, tapped or taken away, and what the cards stand in then. Reduced motion
 * steps every settle, so each lands at once.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { resetStore, setStoreState } from '../../_support/store';
import { I18nProvider } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { __resetMotionState, setReducedMotion } from '../../../platform/channels/motion-state';
import { InputModeProvider } from '../../../ui/design/input-mode';
import { FrameLayoutProvider } from '../../../ui/shell/frame-layout';
import { ObjectShelf } from '../../../ui/shell/bars/objects/ObjectShelf';
import { __resetUprightGrid } from '../../../ui/shell/bars/objects/UprightObjectPanel';

/** The finger's clock, in ms. */
let clock = 0;

/** jsdom has no PointerEvent; a MouseEvent of the pointer's type carries what the handle reads, `after`
 *  ms after the event before it: a second unless a throw says otherwise, so no other release flings. */
function finger(type: string, y: number, after = 1000): void {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: y });
  clock += after;
  Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'touch' }, timeStamp: { value: clock } });
  act(() => { screen.getByTestId('shell-shelf-handle').dispatchEvent(e); });
}

const arrangement = () => screen.getByTestId('shell-shelf-grid').dataset.arrangement;
/** The grid's height the handle reports, and the least and most it may draw it to, in frame px. */
const height = () => {
  const handle = screen.getByTestId('shell-shelf-handle');
  return { now: Number(handle.getAttribute('aria-valuenow')), min: Number(handle.getAttribute('aria-valuemin')), max: Number(handle.getAttribute('aria-valuemax')) };
};

function mount() {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
  setStoreState({ locale: 'en' });
  useEditorStore.getState().setEditMode({ mode: 'object', arm: { kind: 'none' } });
  render(
    <MotionConfig reducedMotion="always">
      <InputModeProvider inputMode="touch" shape="portrait">
        <I18nProvider><FrameLayoutProvider><ObjectShelf /></FrameLayoutProvider></I18nProvider>
      </InputModeProvider>
    </MotionConfig>,
  );
}

/** How far down from 100 a finger takes the handle before the cards turn into the row, in px; the
 *  finger goes back up and lifts where it landed, which leaves the panel as it was. */
function turnsAt(): number {
  finger('pointerdown', 100);
  let dy = 0;
  while (arrangement() === 'grid' && dy < 2000) finger('pointermove', 100 + ++dy);
  for (let back = dy; back > 0; back -= 20) finger('pointermove', 100 + back);
  finger('pointermove', 100);
  finger('pointerup', 100);
  return dy;
}

beforeEach(() => {
  resetStore();
  __resetUprightGrid();
  setReducedMotion(true);
  clock = 0;
});

afterEach(() => {
  cleanup();
  __resetMotionState();
});

describe('the upright object panel let go', () => {
  spec('UI-28', 'a handle let go within the turn\'s slack keeps the cards in the grid they stand in', () => {
    mount();
    expect(arrangement()).toBe('grid');
    const turn = turnsAt();
    expect(arrangement(), 'a drag back where it began keeps the grid').toBe('grid');
    // Just short of where the cards turn: past the turn's height, within its slack.
    finger('pointerdown', 100);
    for (let dy = 20; dy < turn; dy += 20) finger('pointermove', 100 + dy);
    finger('pointermove', 100 + turn - 1);
    expect(arrangement()).toBe('grid');
    finger('pointerup', 100 + turn - 1);
    expect(arrangement()).toBe('grid');
  });

  spec('UI-28', 'a drag the system takes away rests where the finger was, not where the drag began', () => {
    mount();
    const { now: resting } = height();
    finger('pointerdown', 400);
    for (let dy = 20; dy <= 100; dy += 20) finger('pointermove', 400 - dy);
    finger('pointercancel', 400 - 100);
    expect(height().now).toBeGreaterThan(resting + 50);
    expect(height().now).toBeLessThan(height().max);
  });

  spec('UI-28', 'a tap on the handle moves to the next stop up, and from the top back to one row', () => {
    mount();
    const { now: resting, min, max } = height();
    finger('pointerdown', 400);
    finger('pointerup', 400);
    expect(height().now).toBe(max);
    finger('pointerdown', 400);
    finger('pointerup', 400);
    expect(height().now).toBe(min);
    expect(arrangement()).toBe('row');
    finger('pointerdown', 400);
    finger('pointerup', 400);
    expect(height().now).toBe(resting);
    expect(arrangement()).toBe('grid');
  });

  spec('UI-28', 'a slow release keeps the height the finger left, and a quick throw goes on to the stop it is thrown toward', () => {
    mount();
    const { now: resting, min, max } = height();
    // A slow drag up let go half-way to the most stays there.
    finger('pointerdown', 400);
    for (let dy = 20; dy <= 120; dy += 20) finger('pointermove', 400 - dy);
    finger('pointerup', 280);
    const set = height().now;
    expect(set).toBeGreaterThan(resting + 50);
    expect(set).toBeLessThan(max - 50);
    // The same drag thrown at 1250 px a second goes on to the most.
    finger('pointerdown', 400);
    for (let i = 1; i <= 4; i++) finger('pointermove', 400 - 20 * i, 16);
    finger('pointerup', 320, 16);
    expect(height().now).toBe(max);
    // Thrown down as quickly from there, it passes the resting rows and folds to one row.
    finger('pointerdown', 400);
    for (let i = 1; i <= 4; i++) finger('pointermove', 400 + 20 * i, 16);
    finger('pointerup', 480, 16);
    expect(height().now).toBe(min);
  });
});
