// @vitest-environment jsdom
/** A Help demonstration whose renderer cannot be downloaded offers a reload instead of loading forever. */
import { afterEach, expect, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { HelpDemo } from '../../../ui/help/figures/HelpDemo';
import { HELP_SCENES } from '../../../ui/help/figures/scenes';

vi.mock('../../../ui/chrome/loaders', async (original) => ({
  ...(await original<typeof import('../../../ui/chrome/loaders')>()),
  loadMapRenderer: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

spec('UI-22', 'a Help demonstration whose renderer fails to download offers a reload', async () => {
  // A browser with a 2D canvas, so the demo tries to stand its renderer up.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
  render(<HelpDemo scene={HELP_SCENES.camera} />);
  expect(await screen.findByTestId('chunk-failed-notice')).toBeTruthy();
});
