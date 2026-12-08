// @vitest-environment jsdom
/**
 * Windows held upright on a phone, through the rendered windows at a phone's window size: what a
 * reader meets first in Import planet's video guide.
 */
import { afterEach, describe, expect } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { PlanetImportWindow } from '../../../ui/chrome/modals/planet/PlanetImportWindow';
import { JSDOM_WINDOW, sizeWindow } from '../../_support/viewport';
import { resetStore } from '../../_support/store';
import { spec } from '../../_support/spec';

/** The video guide in Import planet on a window `w` by `h`, held as `shape` with `mode` input. */
function guide(w: number, h: number, shape: 'portrait' | 'landscape', mode: 'touch' | 'pc'): void {
  sizeWindow(w, h);
  act(() => { useEditorStore.getState().setInputMode(mode); useEditorStore.getState().setLayoutShape(shape); });
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider><PlanetImportWindow open canEdit onClose={() => {}} /></I18nProvider>
    </MotionConfig>,
  );
  fireEvent.click(screen.getByTestId('planet-import-video'));
}

/** Whether `a` comes before `b` in the window's reading order. */
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('upright windows', () => {
  afterEach(() => {
    cleanup();
    sizeWindow(JSDOM_WINDOW.w, JSDOM_WINDOW.h);
    resetStore();
  });

  spec('UI-31', 'on a phone held upright the video guide shows its example recording before the steps', () => {
    guide(390, 844, 'portrait', 'touch');
    expect(before(screen.getByTestId('scan-example'), screen.getByTestId('scan-steps'))).toBe(true);
  });

  spec('UI-31', 'on a wide screen the video guide leads with its steps beside the example recording', () => {
    guide(1280, 800, 'landscape', 'pc');
    expect(before(screen.getByTestId('scan-steps'), screen.getByTestId('scan-example'))).toBe(true);
  });
});
