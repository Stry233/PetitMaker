// @vitest-environment jsdom
/** The Map illustration shelf's card for a take being made: a loader with no words, an on-device take's ring filling. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { takeWait, versionStore } from '../../../state/stylize-versions';
import type { NeuralWait, StylizeDirection } from '../../../pipelines/stylize/facts';
import { VersionShelf } from '../../../ui/chrome/modals/export/stylize/VersionShelf';
import { spec } from '../../_support/spec';

const NOW = 50_000;

function shelf(running: StylizeDirection) {
  return render(
    <MotionConfig reducedMotion="always">
      <I18nProvider>
        <VersionShelf aspect={4 / 3} versions={[]} selectedId={null} running={running} originalSrc={null}
          onTry={() => {}} onPick={() => {}} onRetire={() => {}} />
      </I18nProvider>
    </MotionConfig>,
  );
}

const card = () => screen.getByRole('progressbar', { name: translateFor('en', 'stylize.painting', { name: translateFor('en', 'stylize.proc_neural_watercolor') }) });
const wait = (next: NeuralWait | null) => act(() => { takeWait.set(next); });

/** The card's reading for assistive technology, and that it shows no words. */
function reads(value: string | null) {
  expect(card().getAttribute('aria-valuenow')).toBe(value);
  expect(card().hasAttribute('aria-valuetext')).toBe(false);
  expect(card().textContent).toBe('');
}

beforeEach(() => {
  versionStore.reset();
  useEditorStore.setState({ locale: 'en' });
  vi.spyOn(performance, 'now').mockReturnValue(NOW);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the card for an on-device take', () => {
  spec('UI-75', 'fills its ring by the bytes downloaded, then shows the spinner while the style loads, with no words', () => {
    shelf('neural-watercolor');
    wait({ step: 'download', loaded: 450, total: 1800 });
    reads('25');

    wait({ step: 'download', loaded: 450, total: null });
    reads(null);

    wait({ step: 'load' });
    reads(null);
  });

  spec('UI-75', 'fills its ring against the measured time, short of full, then shows the spinner once the take runs long, with no words', () => {
    shelf('neural-watercolor');
    wait({ step: 'draw', since: NOW - 2000, estimateMs: 4000 });
    reads('48');

    wait({ step: 'draw', since: NOW - 4500, estimateMs: 4000 });
    reads('95');

    wait({ step: 'draw', since: NOW - 5001, estimateMs: 4000 });
    reads(null);
  });

  spec('UI-75', 'shows the spinner alone before the take reports a step', () => {
    shelf('neural-watercolor');
    reads(null);
    expect(card().querySelectorAll('.pw-busy')).toHaveLength(1);
  });
});

describe('the card for any other take', () => {
  spec('UI-75', 'shows the spinner alone for an online style and a built-in style drawn without a model', () => {
    for (const direction of ['watercolor', 'coloredpencil'] as const) {
      const { unmount } = shelf(direction);
      wait({ step: 'draw', since: NOW - 2000, estimateMs: 4000 });
      const other = screen.getByRole('progressbar');
      expect(other.hasAttribute('aria-valuenow')).toBe(false);
      expect(other.hasAttribute('aria-valuetext')).toBe(false);
      expect(other.textContent).toBe('');
      expect(other.querySelectorAll('.pw-busy')).toHaveLength(1);
      wait(null);
      unmount();
    }
  });
});
