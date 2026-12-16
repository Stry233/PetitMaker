// @vitest-environment jsdom
/**
 * On a wide screen with a mouse, resting on the object shelf's brush button grows it into the pill
 * naming the way to place (EDIT-64), on the folded shelf and in its unfolded explorer alike. jsdom lays
 * nothing out, so the names row's room and the pill word's width are stated as a browser would give them.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider } from '../../../i18n/context';
import { ScaleProvider } from '../../../ui/design/scale';
import { ModeBar } from '../../../ui/shell/controls/modes/ModeBar';
import { useEditorStore } from '../../../state/store';
import { resetStore } from '../../_support/store';

const s = () => useEditorStore.getState();
const BRUSH = 'shell-shelf-brush';

const restore: (() => void)[] = [];
function stub(owner: object, prop: 'clientWidth' | 'offsetWidth', read: (el: HTMLElement) => number | null) {
  const was = Object.getOwnPropertyDescriptor(owner, prop)!;
  Object.defineProperty(owner, prop, { configurable: true, get(this: HTMLElement) { return read(this) ?? was.get!.call(this); } });
  restore.push(() => Object.defineProperty(owner, prop, was));
}

/** The brush button in the unfolded explorer, or on the shelf where `inExplorer` is false. */
const brush = (inExplorer: boolean) => screen.getAllByTestId(BRUSH).find((el) => !!el.closest('[data-testid="objects-explorer"]') === inExplorer)!;

/** A mouse coming to rest on `el`. */
const rest = (el: Element) => fireEvent.pointerEnter(el, { pointerType: 'mouse' });

beforeEach(() => {
  resetStore();
  useEditorStore.setState({ locale: 'en' });
  // A names row with room for every name beside the whole search group, so the field stands open.
  stub(Element.prototype, 'clientWidth', (el) => (el.querySelector(':scope > div > [role="tablist"]') ? 4000 : null));
  // The word the pill shows beside the button's drawing.
  stub(HTMLElement.prototype, 'offsetWidth', (el) => (el.getAttribute('aria-hidden') === 'true' && el.closest(`[data-testid="${BRUSH}"]`) ? 60 : null));
  act(() => { s().setEditMode({ mode: 'object', arm: { kind: 'none' } }); });
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider>
        <ScaleProvider value={0.5}>
          <ModeBar mode="object" surface={null} />
        </ScaleProvider>
      </I18nProvider>
    </MotionConfig>,
  );
});

afterEach(() => {
  cleanup();
  while (restore.length) restore.pop()!();
});

describe('the wide object shelf\'s brush button', () => {
  spec('EDIT-64', 'a mouse resting on it grows it into the pill naming the way to place, on the shelf and in the unfolded explorer', () => {
    rest(brush(false));
    expect(brush(false).getAttribute('data-expanded'), 'the shelf\'s button grows').toBe('true');
    fireEvent.pointerLeave(brush(false), { pointerType: 'mouse' });
    act(() => { s().setObjectExplorer(true); });
    rest(brush(true));
    expect(brush(true).getAttribute('data-expanded'), 'the explorer\'s button grows').toBe('true');
    fireEvent.pointerLeave(brush(true), { pointerType: 'mouse' });
    expect(brush(true).getAttribute('data-expanded'), 'and goes back round as the mouse leaves').toBeNull();
  });
});
