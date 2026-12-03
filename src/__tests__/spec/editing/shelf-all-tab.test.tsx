// @vitest-environment jsdom
/**
 * A card picked from the object shelf's All tab behaves as it does from its own tab: an item standing
 * on half cells is placed one at a time, a flower takes the brush bar and Paint, and Done gives the
 * shelf back on All with the card still armed. The bottom bar is mounted as the shell mounts it.
 */
import { describe, expect, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider } from '../../../i18n/context';
import { translations } from '../../../i18n/translations';
import { ScaleProvider } from '../../../ui/design/scale';
import { ModeBar } from '../../../ui/shell/controls/ModeBar';
import { useEditorStore } from '../../../state/store';
import { armedItemOf } from '../../../state/editing/edit-mode';
import { getCatalogItem } from '../../../state/catalog';
import { placesOneAtATime } from '../../../state/object-geometry';
import { resetStore } from '../../_support/store';

/** The medium trading rack, which stands on half cells, and a flower a stroke can lay. */
const RACK = 'other-medium-trading-rack';
const ROSE = 'flower-rose';
const en = (key: string): string => translations.en[key]!;
const s = () => useEditorStore.getState();

function mount() {
  act(() => { s().setEditMode({ mode: 'object', arm: { kind: 'none' } }); });
  return render(
    <MotionConfig reducedMotion="always">
      <I18nProvider>
        <ScaleProvider value={0.5}>
          <ModeBar mode="object" surface={null} />
        </ScaleProvider>
      </I18nProvider>
    </MotionConfig>,
  );
}

const tab = (key: string) => screen.getByRole('tab', { name: en(key) });
const card = (id: string) => screen.getByRole('button', { name: getCatalogItem(id)!.name.en! });
const brushButton = () => screen.getByTestId('shell-shelf-brush');

/** What the brush button says and allows with `id` picked from the tab named by `key`. */
function brushWith(id: string, key: string): { disabled: string | null; label: string | null } {
  fireEvent.click(tab(key));
  fireEvent.click(card(id));
  expect(armedItemOf(s())).toBe(id);
  const state = { disabled: brushButton().getAttribute('aria-disabled'), label: brushButton().getAttribute('aria-label') };
  fireEvent.click(card(id));
  return state;
}

beforeEach(() => {
  resetStore();
  useEditorStore.setState({ locale: 'en' });
});

afterEach(() => cleanup());

describe('a card picked from All', () => {
  spec('EDIT-83', 'stands on half cells as from its own tab: placed one at a time, with Paint unavailable', () => {
    expect(placesOneAtATime(getCatalogItem(RACK))).toBe(true);
    mount();
    expect(tab('shelf.tab_all').getAttribute('aria-selected')).toBe('true');
    const fromAll = brushWith(RACK, 'shelf.tab_all');
    expect(fromAll).toEqual({ disabled: 'true', label: en('objects.one_at_a_time') });
    expect(brushWith(RACK, 'shelf.tab_other')).toEqual(fromAll);
  });

  spec('EDIT-83', 'takes the brush bar and Paint as from its own tab, and Done gives back All with it armed', () => {
    mount();
    const fromAll = brushWith(ROSE, 'shelf.tab_all');
    expect(fromAll).toEqual({ disabled: 'false', label: en('objects.brush') });
    expect(brushWith(ROSE, 'shelf.tab_flora')).toEqual(fromAll);

    fireEvent.click(tab('shelf.tab_all'));
    fireEvent.click(card(ROSE));
    fireEvent.click(brushButton());
    fireEvent.click(screen.getByRole('button', { name: en('objects.paint') }));
    expect(s().objectBrush).toBe('paint');
    fireEvent.click(screen.getByRole('button', { name: en('objects.brush_done') }));
    expect(armedItemOf(s())).toBe(ROSE);
    expect(tab('shelf.tab_all').getAttribute('aria-selected')).toBe('true');
    expect(card(ROSE).getAttribute('aria-pressed')).toBe('true');
  });

  spec('EDIT-83', 'stays armed on a switch to its own tab and is put down on a switch to another', () => {
    mount();
    fireEvent.click(card(ROSE));
    fireEvent.click(tab('shelf.tab_flora'));
    expect(armedItemOf(s())).toBe(ROSE);
    fireEvent.click(tab('shelf.tab_all'));
    expect(armedItemOf(s())).toBe(ROSE);
    fireEvent.click(tab('shelf.tab_facility'));
    expect(armedItemOf(s())).toBeNull();
  });
});
