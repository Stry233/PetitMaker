// @vitest-environment jsdom
/**
 * A press outside the object shelf's unfolded explorer folds it (EDIT-91): on the map the press does
 * nothing more, and on a mode's tile it also opens that mode, as leaving Objects folds the explorer.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider } from '../../../i18n/context';
import { ScaleProvider } from '../../../ui/design/scale';
import { ModeBar } from '../../../ui/shell/controls/modes/ModeBar';
import { MODE_DECK_ATTR } from '../../../ui/shell/frame';
import { useEditorStore } from '../../../state/store';
import { resetStore } from '../../_support/store';
import { useSurfaceScope } from '../../../ui/primitives/surface/surface-scope';

const s = () => useEditorStore.getState();

/** A hint bubble nobody asked for, standing open beside the explorer. */
function Notice() {
  const root = useRef<HTMLDivElement>(null);
  useSurfaceScope({ open: true, root, onClose: () => {}, outside: 'notice' });
  return <div ref={root}>Hint</div>;
}

function mount(pressed: { tile: number; map: number }, { notice = false } = {}) {
  act(() => { s().setEditMode({ mode: 'object', arm: { kind: 'none' } }); });
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider>
        <ScaleProvider value={0.5}>
          <ModeBar mode="object" surface={null} />
          {notice ? <Notice /> : null}
          <div data-testid="map" onClick={() => { pressed.map++; }} />
          <div {...{ [MODE_DECK_ATTR]: '' }}>
            <button type="button" onClick={() => { pressed.tile++; s().setEditMode({ mode: 'blueprint' }); }}>Blueprint</button>
          </div>
        </ScaleProvider>
      </I18nProvider>
    </MotionConfig>,
  );
  act(() => { s().setObjectExplorer(true); });
  expect(screen.getByTestId('objects-explorer'), 'the explorer stands unfolded').toBeTruthy();
}

/** A mouse press and the click it completes, at one moment of the page's clock: a click counts as its
 *  press's only for a time after it, and the fold drawn between the two takes the machine's time. */
function press(el: Element) {
  const at = performance.now();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => at);
  try {
    fireEvent.pointerDown(el, { button: 0, pointerType: 'mouse' });
    fireEvent.pointerUp(el, { button: 0, pointerType: 'mouse' });
    fireEvent.click(el);
  } finally {
    clock.mockRestore();
  }
}

beforeEach(() => {
  resetStore();
  useEditorStore.setState({ locale: 'en' });
});

afterEach(cleanup);

describe('a press outside the unfolded object explorer', () => {
  spec('EDIT-91', 'a press on the map folds the explorer and does nothing more', () => {
    const pressed = { tile: 0, map: 0 };
    mount(pressed);
    press(screen.getByTestId('map'));
    expect(s().objectExplorer).toBe(false);
    expect(pressed.map, 'the map never hears the press').toBe(0);
    expect(s().editMode.mode).toBe('object');
  });

  spec('EDIT-91', 'a press on a mode tile folds the explorer and opens that mode', () => {
    const pressed = { tile: 0, map: 0 };
    mount(pressed);
    press(screen.getByRole('button', { name: 'Blueprint' }));
    expect(pressed.tile, 'the tile hears its press').toBe(1);
    expect(s().editMode.mode).toBe('blueprint');
    expect(s().objectExplorer).toBe(false);
  });

  spec('EDIT-91', 'a hint standing beside the explorer does not keep a mode tile from opening its mode', () => {
    const pressed = { tile: 0, map: 0 };
    mount(pressed, { notice: true });
    press(screen.getByRole('button', { name: 'Blueprint' }));
    expect(pressed.tile, 'the tile hears its press').toBe(1);
    expect(s().editMode.mode).toBe('blueprint');
  });
});
