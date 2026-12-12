// @vitest-environment jsdom
/** The map read through roles and names: the view on screen is one image named as the map, and the
 *  view standing hidden behind it is not read. */
import '../../_support/pixi-env';
import { afterEach, beforeEach, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider, translate } from '../../../i18n/context';
import { MapViews } from '../../../ui/app/MapViews';
import { resetStore, setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';

beforeEach(() => {
  resetStore();
  setStoreState({ gridState: makeState(20, 20) });
});
afterEach(cleanup);

const mount = () => render(<MotionConfig reducedMotion="always"><I18nProvider><MapViews /></I18nProvider></MotionConfig>);

spec('UI-96', 'the 2D view is one image named as the map', () => {
  mount();
  expect(screen.getAllByRole('img', { name: translate('a11y.map') })).toHaveLength(1);
});

spec('UI-96', 'the 3D view takes the name and the hidden 2D view is not read', () => {
  mount();
  act(() => { setStoreState({ viewMode: '3d' }); });
  const maps = screen.getAllByRole('img', { name: translate('a11y.map') });
  expect(maps).toHaveLength(1);
  expect(maps[0]!.getAttribute('data-testid')).toBe('editor3d-canvas');
});
