// @vitest-environment jsdom
/**
 * A dock at the foot shallower than the assistant's head scrolls as a whole, her desk seat with it.
 * Her layer stands over the map, so she follows the seat and, while the plate is scrolled, is drawn
 * only inside it: a seat scrolled past the plate's top never shows her above the dock. A plate at its
 * top, as every deep dock stands, draws her whole. jsdom lays out the plate, the seat and
 * her from their inline boxes (`installWebAnimations`); a cell of the window is one CSS px.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { CharacterHost } from '../../../../ui/agent/character/CharacterHost';
import { getCharacterHandle } from '../../../../ui/agent/character/Character';
import { setDeskSeat } from '../../../../ui/agent/character/seat';
import { CHARACTER_SEAT } from '../../../../ui/shell/panel-frame';
import { installWebAnimations } from '../../../_support/web-animations';
import { spec } from '../../../_support/spec';

let env: ReturnType<typeof installWebAnimations>;

/** The plate's visible box: the window's foot, 96 px deep. */
const PLATE = { top: 384, height: 96 };

function box(el: HTMLElement, top: number, size: { width: number; height: number }): void {
  Object.assign(el.style, { position: 'fixed', left: '0px', top: `${top}px`, width: `${size.width}px`, height: `${size.height}px` });
}

/** A scrolling plate with her desk seat `seatTop` px down the window, and her host mounted on it. */
function mountInPlate(seatTop: number): { plate: HTMLElement; seat: HTMLElement } {
  const plate = document.createElement('div');
  plate.setAttribute('data-seat', '');
  box(plate, PLATE.top, { width: 360, height: PLATE.height });
  plate.style.overflowY = 'auto';
  const seat = document.createElement('div');
  seat.setAttribute('data-seat', '');
  box(seat, seatTop, { width: CHARACTER_SEAT.w, height: CHARACTER_SEAT.w });
  plate.appendChild(seat);
  // Her folded seat stands where the desk seat does, so the open panel carries her no distance.
  const folded = document.createElement('div');
  folded.setAttribute('data-seat', '');
  box(folded, seatTop, { width: CHARACTER_SEAT.w, height: CHARACTER_SEAT.w });
  document.body.append(plate, folded);
  setDeskSeat(seat);
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider>
        <CharacterHost entranceRef={{ current: folded }} open connected size={CHARACTER_SEAT.w} />
      </I18nProvider>
    </MotionConfig>,
  );
  return { plate, seat };
}

/** The plate scrolled `top` px down its content, as a finger leaves it; jsdom keeps no scroll offset. */
function scrollTo(plate: HTMLElement, top: number): void {
  Object.defineProperty(plate, 'scrollTop', { configurable: true, value: top });
  act(() => { plate.dispatchEvent(new Event('scroll')); });
}

/** The top of her that is drawn: where she stands, past the inset her clip cuts from her top. */
function drawnTop(): number {
  const el = getCharacterHandle()!.el;
  const inset = /^inset\(([-\d.]+)px/.exec(el.style.clipPath)?.[1];
  return el.getBoundingClientRect().top + (inset === undefined ? 0 : Number(inset));
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 480 });
  useEditorStore.setState({ locale: 'en' });
  env = installWebAnimations('[data-seat], [data-testid="pw-character"]');
});

afterEach(() => {
  cleanup();
  setDeskSeat(null);
  env.restore();
  document.body.innerHTML = '';
});

describe('the character over a plate that scrolls', () => {
  spec('UI-32', 'a seat scrolled past the plate\'s top draws her only inside the plate, and whole once it is back', async () => {
    const { plate, seat } = mountInPlate(PLATE.top + 8);
    await act(async () => {});
    expect(getCharacterHandle()!.el.style.clipPath, 'a seat inside the plate draws her whole').toBe('');

    box(seat, PLATE.top - 40, { width: CHARACTER_SEAT.w, height: CHARACTER_SEAT.w });
    scrollTo(plate, 48);
    expect(getCharacterHandle()!.el.getBoundingClientRect().top, 'she follows the seat').toBeLessThan(PLATE.top);
    expect(drawnTop()).toBe(PLATE.top);

    box(seat, PLATE.top + 8, { width: CHARACTER_SEAT.w, height: CHARACTER_SEAT.w });
    scrollTo(plate, 0);
    expect(getCharacterHandle()!.el.style.clipPath).toBe('');
  });

  spec('UI-32', 'a plate at its top draws her whole, her artwork reaching past its edge included, as a deep dock does', async () => {
    const { plate, seat } = mountInPlate(PLATE.top - 12);
    await act(async () => {});
    expect(getCharacterHandle()!.el.getBoundingClientRect().top).toBeLessThan(PLATE.top);
    expect(getCharacterHandle()!.el.style.clipPath).toBe('');
    // A glide moving her seat while the plate stands at its top cuts nothing either.
    box(seat, PLATE.top - 200, { width: CHARACTER_SEAT.w, height: CHARACTER_SEAT.w });
    scrollTo(plate, 0);
    expect(getCharacterHandle()!.el.style.clipPath).toBe('');
  });
});
