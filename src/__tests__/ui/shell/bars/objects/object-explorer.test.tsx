// @vitest-environment jsdom
/** The wide object shelf unfolded into its explorer: how it opens and folds, what it lists and finds,
 *  what a press on its cards arms, and that it offers none of the Blueprint library's filing. */
import { afterEach, beforeEach, expect } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../../../_support/spec';
import { setStoreState } from '../../../../_support/store';
import { I18nProvider, localizedName, translate } from '../../../../../i18n/context';
import { useEditorStore } from '../../../../../state/store';
import { armedItemOf, armedPicksOf } from '../../../../../state/editing/edit-mode';
import { shelfItems, tabItems } from '../../../../../state/object-shelf-view';
import { catalogSearchTerms } from '../../../../../i18n/terms/search-terms';
import { backOut } from '../../../../../editor/back/back-out';
import { InputModeProvider } from '../../../../../ui/design/input-mode';
import { FrameLayoutProvider } from '../../../../../ui/shell/frame-layout';
import { ObjectShelf } from '../../../../../ui/shell/bars/objects/ObjectShelf';
import type { InputMode } from '../../../../../platform/device/input-mode';
import { ItemCategory } from '../../../../../config/catalog/categories';
import { isCarried } from '../../../../../view/interaction/pointer/carry';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setEditMode({ mode: null, arm: { kind: 'none' } });
});

function mount(inputMode: InputMode = 'pc') {
  setStoreState({ locale: 'en' });
  useEditorStore.getState().setEditMode({ mode: 'object', arm: { kind: 'none' } });
  return render(
    <MotionConfig reducedMotion="always">
      <InputModeProvider inputMode={inputMode} shape="landscape">
        <I18nProvider><FrameLayoutProvider><ObjectShelf /></FrameLayoutProvider></I18nProvider>
      </InputModeProvider>
    </MotionConfig>,
  );
}

const explorer = () => screen.queryByTestId('objects-explorer');
const unfold = () => act(() => { fireEvent.click(screen.getByTestId('shell-objects-unfold')); });
const cards = () => within(screen.getByTestId('objects-explorer-cards')).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const namesOf = (items: readonly { name: Parameters<typeof localizedName>[0] }[]) => items.map((item) => localizedName(item.name, 'en'));
const categories = () => within(explorer()!).getByRole('tablist', { name: translate('mode.object') });

spec('EDIT-90', 'the square unfolds the shelf into the explorer and the fold button folds it', () => {
  mount();
  expect(explorer()).toBeNull();
  const square = screen.getByTestId('shell-objects-unfold');
  expect(square.getAttribute('aria-label')).toBe(translate('blueprint.unfold'));
  unfold();
  expect(explorer()).not.toBeNull();
  // The strip gives way to the explorer, whose list holds every category of the shelf with its count.
  expect(screen.queryByTestId('shell-objects-unfold')).toBeNull();
  const tabs = within(categories()).getAllByRole('tab');
  expect(tabs[0]!.getAttribute('aria-label')).toBe(translate('shelf.tab_all'));
  expect(within(tabs[0]!).getByText(String(tabItems('all').length))).toBeTruthy();
  const fold = screen.getByTestId('shell-objects-fold');
  expect(fold.getAttribute('aria-pressed')).toBe('true');
  act(() => { fireEvent.click(fold); });
  expect(explorer()).toBeNull();
  expect(screen.getByTestId('shell-objects-unfold')).toBeTruthy();
});

spec('EDIT-90', 'the explorer lists the category\'s items and the search filters them, kept across a fold', () => {
  mount();
  act(() => { fireEvent.click(screen.getByRole('tab', { name: translate('shelf.tab_tree') })); });
  unfold();
  // The category the strip showed stays open.
  expect(within(categories()).getByRole('tab', { name: translate('shelf.tab_tree') }).getAttribute('aria-selected')).toBe('true');
  expect(cards()).toEqual(expect.arrayContaining(namesOf(tabItems(ItemCategory.Tree))));
  act(() => { fireEvent.click(within(categories()).getByRole('tab', { name: translate('shelf.tab_flora') })); });
  expect(cards()).toEqual(expect.arrayContaining(namesOf(tabItems(ItemCategory.Flora))));
  expect(cards().length).toBeLessThanOrEqual(tabItems(ItemCategory.Flora).length + 1);
  act(() => { fireEvent.change(within(explorer()!).getByRole('searchbox'), { target: { value: 'bridge' } }); });
  const found = namesOf(shelfItems('bridge', 'all', 'en', catalogSearchTerms('en')));
  expect(found.length).toBeGreaterThan(0);
  expect(cards()).toEqual(found);
  // The query typed in the explorer is the folded shelf's query too.
  act(() => { fireEvent.click(screen.getByTestId('shell-objects-fold')); });
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('bridge');
});

spec('EDIT-91', 'a press on a card arms it as the shelf does and folds the explorer; Ctrl adds and keeps it open', () => {
  mount();
  act(() => { fireEvent.click(screen.getByRole('tab', { name: translate('shelf.tab_tree') })); });
  unfold();
  const [first, second] = tabItems(ItemCategory.Tree);
  const card = (id: string) => screen.getByTestId('objects-explorer-cards').querySelector<HTMLElement>(`[data-catalog-id="${id}"]`)!;
  act(() => { fireEvent.click(card(first!.id)); });
  expect(armedItemOf(useEditorStore.getState())).toBe(first!.id);
  expect(explorer()).toBeNull();
  // The strip shows the armed card as armed.
  expect(screen.getByRole('button', { name: localizedName(first!.name, 'en') }).getAttribute('aria-pressed')).toBe('true');
  unfold();
  act(() => { fireEvent.click(card(second!.id), { ctrlKey: true }); });
  expect(armedPicksOf(useEditorStore.getState())).toEqual([first!.id, second!.id]);
  expect(explorer()).not.toBeNull();
});

spec('EDIT-90', 'the explorer offers none of the Blueprint library\'s filing', () => {
  for (const mode of ['pc', 'touch'] as const) {
    mount(mode);
    unfold();
    const shown = explorer()!;
    for (const key of ['blueprint.new_folder', 'blueprint.export', 'blueprint.import', 'blueprint.pick', 'blueprint.new'] as const) {
      expect(within(shown).queryByRole('button', { name: translate(key) })).toBeNull();
    }
    expect(within(shown).queryByTestId('shell-blueprint-bin')).toBeNull();
    // Besides the categories and the cards, the head holds only the brush button, the search, the grid and
    // details switch and the fold button.
    const cardsBox = screen.getByTestId('objects-explorer-cards');
    const head = within(shown).getAllByRole('button').filter((b) => !cardsBox.contains(b) && b.getAttribute('role') !== 'tab');
    expect(head.map((b) => b.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining([translate('blueprint.unfold'), translate('blueprint.view_grid'), translate('blueprint.view_list')]),
    );
    expect(head.length).toBeLessThanOrEqual(5);
    cleanup();
    useEditorStore.getState().setObjectExplorer(false);
  }
});

spec('EDIT-90', 'Escape, a press outside it and leaving Objects fold the explorer', () => {
  mount();
  unfold();
  act(() => { backOut(); });
  expect(explorer()).toBeNull();
  unfold();
  act(() => { fireEvent.pointerDown(document.body); });
  expect(explorer()).toBeNull();
  unfold();
  act(() => { useEditorStore.getState().setEditMode({ mode: 'road' }); });
  expect(useEditorStore.getState().objectExplorer).toBe(false);
});

/** jsdom has no PointerEvent; a MouseEvent of the pointer type carries what the card reads. */
function pointer(el: Element, type: string, { x = 0, y = 0 } = {}): void {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperties(e, { pointerId: { value: 3 }, pointerType: { value: 'mouse' } });
  act(() => { el.dispatchEvent(e); });
}

spec('EDIT-91', 'a card carried out of the explorer folds it, and the explorer unfolds again as the carry ends', () => {
  mount();
  act(() => { fireEvent.click(screen.getByRole('tab', { name: translate('shelf.tab_tree') })); });
  unfold();
  const id = tabItems(ItemCategory.Tree)[0]!.id;
  const card = () => screen.getByTestId('objects-explorer-cards').querySelector<HTMLElement>(`[data-catalog-id="${id}"]`)!;
  // Nothing under the pointer is a map, so the carry ends put back over the shelf.
  document.elementFromPoint = () => card();
  try {
    const held = card();
    pointer(held, 'pointerdown', { x: 50, y: 50 });
    pointer(held, 'pointermove', { x: 50, y: 20 });
    expect(isCarried(3)).toBe(true);
    // Folded for the carry, the card holding the pointer stays mounted out of sight.
    expect(useEditorStore.getState().objectExplorer).toBe(false);
    expect(held.isConnected).toBe(true);
    pointer(held, 'pointerup', { x: 50, y: 20 });
    expect(isCarried(3)).toBe(false);
    expect(useEditorStore.getState().objectExplorer).toBe(true);
    expect(explorer()).not.toBeNull();
    expect(screen.queryByTestId('shell-objects-unfold')).toBeNull();
  } finally {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  }
});

spec('EDIT-90', 'the switch shows the category as a details list, and a row press arms the object as its card does', () => {
  mount();
  act(() => { fireEvent.click(screen.getByRole('tab', { name: translate('shelf.tab_tree') })); });
  unfold();
  act(() => { fireEvent.click(within(explorer()!).getByRole('button', { name: translate('blueprint.view_list') })); });
  const trees = tabItems(ItemCategory.Tree);
  // One row per object, after the planting card's, each naming its size, load and how many the map holds.
  expect(cards()).toEqual([translate('smart.patch'), ...namesOf(trees)]);
  const first = trees[0]!;
  const row = screen.getByTestId('objects-explorer-cards').querySelector<HTMLElement>(`[data-catalog-id="${first.id}"]`)!;
  expect(row.textContent).toContain(`${first.width}×${first.height}`);
  act(() => { fireEvent.click(row); });
  expect(armedItemOf(useEditorStore.getState())).toBe(first.id);
  expect(explorer()).toBeNull();
  // The explorer opens again on the view it was left in.
  unfold();
  expect(within(explorer()!).getByRole('button', { name: translate('blueprint.view_list') }).getAttribute('aria-pressed')).toBe('true');
});

spec('EDIT-91', 'the brush button opens the brush bar over the unfolded explorer without folding it, and closing the bar gives it back unfolded', () => {
  mount();
  act(() => { fireEvent.click(screen.getByRole('tab', { name: translate('shelf.tab_tree') })); });
  unfold();
  act(() => { fireEvent.click(within(explorer()!).getByRole('button', { name: translate('objects.brush') })); });
  expect(useEditorStore.getState().objectBrushBar).toBe(true);
  expect(useEditorStore.getState().objectExplorer).toBe(true);
  // Under the bar the explorer folds to no press: a press on the map paints rather than folding it.
  act(() => { fireEvent.pointerDown(document.body); });
  expect(useEditorStore.getState().objectExplorer).toBe(true);
  act(() => { useEditorStore.getState().setObjectBrushBar(false); });
  expect(useEditorStore.getState().objectExplorer).toBe(true);
  expect(explorer()).not.toBeNull();
  // A shelf folded when the bar opened comes back folded.
  act(() => { fireEvent.click(screen.getByTestId('shell-objects-fold')); });
  act(() => { useEditorStore.getState().setObjectBrushBar(true); });
  act(() => { useEditorStore.getState().setObjectBrushBar(false); });
  expect(useEditorStore.getState().objectExplorer).toBe(false);
  expect(explorer()).toBeNull();
});
