// @vitest-environment jsdom
/** The layer panel read through roles and names alone: which layer a row and its eye and lock belong
 *  to, whether that layer is shown or locked, and which row is the current layer's. */
import { afterEach, beforeEach, expect } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../../../_support/spec';
import { I18nProvider, translate } from '../../../../../i18n/context';
import { layerName } from '../../../../../i18n/terms/layer-name';
import { LayerPanel } from '../../../../../ui/shell/controls/layers/LayerPanel';
import { useEditorStore } from '../../../../../state/store';
import { contentShown } from '../../../../../state/map/content-view';
import { resetStore, setStoreState } from '../../../../_support/store';
import { makeState } from '../../../../_support/map-state';

beforeEach(() => {
  resetStore();
  setStoreState({ gridState: makeState(20, 20) });
});
afterEach(cleanup);

function mount(): HTMLElement {
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider><LayerPanel mode="column" onMode={() => {}} right={0} top={0} maxHeight={2000} /></I18nProvider>
    </MotionConfig>,
  );
  return screen.getByRole('group', { name: translate('layer.title') });
}

/** The row of the layer at `elevation`, by its name at rest or as the current layer. */
function row(panel: HTMLElement, elevation: number, current = false): HTMLElement {
  const layer = layerName(translate, elevation);
  return within(panel).getByRole('group', { name: current ? translate('layer.row_current', { layer }) : layer });
}

spec('UI-97', 'each eye and lock names its layer and says whether it is shown or locked', () => {
  const panel = mount();
  const layer = layerName(translate, 1);
  const eye = within(row(panel, 1)).getByRole('button', { name: translate('layer.show', { layer }) });
  const lock = within(row(panel, 1)).getByRole('button', { name: translate('layer.lock', { layer }) });
  expect(eye.getAttribute('aria-pressed')).toBe('true');
  expect(lock.getAttribute('aria-pressed')).toBe('false');

  act(() => { eye.click(); });
  act(() => { lock.click(); });
  expect(useEditorStore.getState().layerVisibility[1]).toBe(false);
  expect(eye.getAttribute('aria-pressed')).toBe('false');
  expect(lock.getAttribute('aria-pressed')).toBe('true');
});

spec('UI-97', 'no two controls of the panel share a name, the notes row included', () => {
  const panel = mount();
  const notes = translate('annot.layer');
  expect(within(panel).getByRole('button', { name: translate('layer.show', { layer: notes }) }).getAttribute('aria-pressed')).toBe('true');
  expect(within(panel).getByRole('button', { name: translate('layer.lock', { layer: notes }) }).getAttribute('aria-pressed')).toBe('false');
  const names = within(panel).getAllByRole('button').map((button) => button.getAttribute('aria-label'));
  expect(new Set(names).size).toBe(names.length);
});

spec('UI-97', 'the row of the layer a stroke works on says it is the current layer', () => {
  const panel = mount();
  expect(row(panel, 0, true)).toBeTruthy();
  act(() => { useEditorStore.getState().setDisplayLayer(2); });
  expect(row(panel, 2, true)).toBeTruthy();
  expect(row(panel, 0)).toBeTruthy();
});

spec('UI-131', 'one switch steps through everything, terrain and flooring, and terrain alone, named for what is drawn', () => {
  const panel = mount();
  const names = ['a11y.content_all', 'a11y.content_floor', 'a11y.content_terrain', 'a11y.content_all'] as const;
  const views = names.map((name) => {
    const button = within(panel).getByRole('button', { name: translate(name) });
    const view = contentShown(useEditorStore.getState());
    act(() => { button.click(); });
    return view;
  });
  expect(views).toEqual(['all', 'floor', 'terrain', 'all']);
});
