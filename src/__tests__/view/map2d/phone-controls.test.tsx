// @vitest-environment jsdom
/** On a phone the 2D view puts no control of its own on the page: every control a reader meets is
 *  the editor's, named in the reader's language. */
import '../../_support/pixi-env';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { PixiCanvas } from '../../../view/map2d/PixiCanvas';
import { resetStore, setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';

// The renderer library reads the device from the user agent as it loads.
vi.hoisted(() => {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
});

beforeEach(() => {
  resetStore();
  setStoreState({ gridState: makeState(20, 20) });
});
afterEach(cleanup);

it('mounts the 2D view on a phone without adding a button to the page', () => {
  render(<PixiCanvas reveal={{ duration: 0 }} viewSwitch={{ fadeMs: 0, keepBuilt: false }} />);
  expect(document.querySelector('canvas')).not.toBeNull();
  expect([...document.querySelectorAll('button')].map((button) => button.title)).toEqual([]);
});
