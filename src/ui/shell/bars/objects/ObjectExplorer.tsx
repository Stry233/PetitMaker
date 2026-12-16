/**
 * The object shelf unfolded on a wide window: the band standing window wide over the column and the
 * character's seat, the shelf's categories as a list down its left with how many objects each holds,
 * and beside them the open category's title and count, the brush button, the search and the fold
 * button over the category's cards in a larger grid, each named as the upright grid names its cards.
 * It shares the shelf's category and search (`use-object-shelf.tsx`) and Blueprint's explorer frame
 * (`explorer/ExplorerFrame.tsx`), with none of the library's filing. A press arms a card as the
 * shelf's does and folds the explorer, a Ctrl press adds a card and keeps it open, and a carried card
 * folds it as it leaves and unfolds it again as the carry ends; Escape or a press outside folds it
 * (`useSurfaceScope`).
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import { unfoldObjectShelf } from '../../../../editor/editing/object-shelf';
import { tabItems } from '../../../../state/catalog/object-shelf-view';
import type { ShelfTabId } from '../../../../config/catalog/categories';
import { useTouchMode } from '../../../design/input-mode';
import { ScaleProvider, usePx } from '../../../design/scale';
import { SPACE } from '../../../design/styles';
import { useScrollFade } from '../../../primitives/scroll/scroll-fade';
import { useSurfaceScope } from '../../../primitives/surface/surface-scope';
import { MODE_DECK_ATTR } from '../../frame';
import { useSwapReel } from '../../../primitives/motion/use-swap-clip';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { ACTION_GROWS } from '../blueprint/BlueprintCard';
import { EXPLORER, ExplorerEntry, ExplorerFrame, ExplorerNav, FoldButton, headFamily } from '../explorer/ExplorerFrame';
import { SEARCH_RIDE, SQUARE_RIDE, usePieces } from '../explorer/unfold-pieces';
import { centreSpanIn } from '../shelf/row-scroll';
import { DETAIL_INK, HeadLabel, LIST, ListCell, ListHeadRow, ListRowFrame, ViewSwitch } from '../explorer/ExplorerList';
import { formatLoad } from '../../../../i18n/load';
import { ON_DARK } from '../../../design/tokens';
import { ItemCard, ItemPicture, SmartCard, SmartCardPicture } from './ItemCard';
import { ROW, SEARCH, UPRIGHT_GRID } from '../shelf/object-shelf';
import { ShelfBrushButton } from './ShelfBrushButton';
import { CELL_NAME_H, ShelfGridCell } from './ShelfGridCell';
import { ShelfSearchField } from '../shelf/ShelfSearchField';
import { ShelfSearchPill, underOpenSearch } from '../shelf/ShelfSearchPill';
import { categoryPieces, NoMatch, type ObjectShelfModel } from './use-object-shelf';
import { useWindowRange } from '../../../primitives/scroll/use-window-range';
import { useFrameLayout } from '../../frame-layout';
import { ScrollerWithBar, useShelfScrollbar } from '../shelf/ShelfScrollbar';

/** How much larger the explorer's cards stand than the row's. */
const EXPLORER_CARD = 1.25;

/** The air between the grid's rows, in css px. */
const ROW_GAP = SPACE[6];

/** A grid row's height for cards of `card` css px on the row, in whole px, so every row of a grid that
 *  draws only its rows near the view steps the same. */
const cellHeight = (card: number): number => Math.ceil(card * EXPLORER_CARD + UPRIGHT_GRID.gap / 2 + CELL_NAME_H);

/** The explorer's grid for a window `width` css px wide whose unfolded band stands `height` css px tall
 *  and cards of `card` css px on the row: its columns, the rows its view shows (one more for a part
 *  row), the css px from one row's top to the next's and the room the view stands in. */
function explorerGrid(width: number, height: number, card: number): { columns: number; rows: number; stride: number; view: number } {
  const cell = card * EXPLORER_CARD;
  const grid = width - 2 * EXPLORER.inset - EXPLORER.nav - 2 * EXPLORER.gap - 1;
  const columns = Math.max(1, Math.floor((grid + EXPLORER.card) / (cell + EXPLORER.card)));
  const stride = cellHeight(card) + ROW_GAP;
  const view = height - EXPLORER.top - EXPLORER.inset - EXPLORER.head - SPACE[8];
  return { columns, rows: Math.max(1, Math.ceil(view / stride) + 1), stride, view };
}

/** How many of the open category's cards the explorer's first screen can show, in reading order, for a
 *  window `width` css px wide whose unfolded band stands `height` css px tall and cards of `card` css px
 *  on the row, past the planting card. The cards a fold or an unfolding carries between the row and
 *  the grid are among them. */
export function explorerFirstScreen(width: number, height: number, card: number): number {
  const { columns, rows } = explorerGrid(width, height, card);
  return columns * rows;
}

/** The explorer's two views: the grid of cards and the details list. */
export type ExplorerViewKind = 'grid' | 'list';

/** On the explorer's grid or details list, which its switch re-arranges (`UnfoldingShelf.tsx`'s `arrange`). */
const OBJECTS_VIEW_ATTR = 'data-objects-view';

/** The id of the scroller holding the grid or the details list, which its bar names. */
const VIEW_ID = 'objects-explorer-view';

/** The explorer's grid or details list inside `root`, or null where it stands folded. */
export const objectsViewIn = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>(`[${OBJECTS_VIEW_ATTR}]`);

/** The details list's columns: the picture, the name at twice a detail's share, then the size, the load
 *  and how many the map holds. */
const LIST_COLUMNS = `${LIST.thumb.w}px minmax(0, 2fr) repeat(3, minmax(0, 1fr))`;

/** The planting card's key where an item's catalog id stands. */
const PATCH = 'patch';

/** A card's piece, the same on the row and in the explorer: an item's by its catalog id, the planting
 *  card's for null. */
export const itemPiece = (id: string | null): string => `item:${id ?? PATCH}`;

/** `root` is the shelf's root, band and all, a press outside which folds the explorer while `open`;
 *  `onCarry` hears a card of it leave in the hand and that carry end. */
export function ObjectExplorer({ model, root, open, height, onCarry, view, setView }: {
  model: ObjectShelfModel; root: RefObject<HTMLElement | null>; open: boolean; height: number; onCarry: (carried: boolean) => void;
  /** The grid or the details list, which the head's switch sets. */
  view: ExplorerViewKind; setView: (view: ExplorerViewKind) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const touch = useTouchMode();
  const piece = usePieces();
  const reduced = useReducedMotionConfig();
  const { px, scale } = usePx();
  const { size, gap } = headFamily(SEARCH.h, touch);
  const fold = () => unfoldObjectShelf(false);
  // A mode's tile still opens its mode, which leaving Objects folds the explorer for.
  useSurfaceScope({ open, onClose: fold, root, outside: true, passOn: MODE_DECK_ATTR });
  // In touch mode the search is a round button that opens into the field over the controls before it;
  // a query typed before stays in sight.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = touch && (searchOpen || model.query !== '');
  const under = underOpenSearch(searchShown, reduced);
  const { items, counts, patch, isSelected, revealing, revealed } = model;
  const reelKey = model.searching ? 'search' : model.tab;
  // The grid the explorer unfolds to stands at once, its cards travelling in as pieces of the
  // unfolding; another category or search brings a fresh reel in.
  const swap = useSwapReel(reelKey, { fromRest: true, axes: 'block' });
  const gridRef = useRef<HTMLDivElement>(null);
  const fade = useScrollFade(gridRef, 'y');
  const scroll = useShelfScrollbar(gridRef, { id: VIEW_ID, axis: 'y', content: [items.length, view, reelKey, !!patch], reset: '' });
  const [reachedId, setReachedId] = useState<string | null>(null);
  useEffect(() => setReachedId(null), [reelKey]);
  const holds = useMemo(() => new Map<ShelfTabId, number>(model.tabs.map((tab) => [tab.id, tabItems(tab.id).length])), [model.tabs]);

  const cellW = px(ROW.card) * EXPLORER_CARD;
  // A hovered card grows past its cell; the grid keeps that room inside its scroll.
  const bleed = SPACE[4] + Math.ceil((cellW * (ACTION_GROWS - 1)) / 2);
  // Only the cards or rows near the view stand in the page, the planting card first among them; before
  // the view has a size, the window's width and the band's height stand for it.
  const layout = useFrameLayout();
  const leads = patch ? 1 : 0;
  const planned = layout ? explorerGrid(layout.width, height, px(ROW.card)) : null;
  const shown = useWindowRange(gridRef, {
    count: items.length + leads, axis: 'y', reset: `${view}|${reelKey}`,
    guess: planned && (view === 'list'
      ? { stride: LIST.row.wide, lead: 0, per: 1, view: planned.view }
      : { stride: planned.stride, lead: bleed, per: planned.columns, view: planned.view }),
  });
  const kept = items.slice(Math.max(0, shown.start - leads), Math.max(0, shown.end - leads));
  const indexOf = (i: number) => Math.max(shown.start, leads) + i;

  // A revealed card comes to the middle of the grid.
  useEffect(() => {
    const grid = gridRef.current;
    const index = revealing ? items.findIndex((item) => item.id === revealing) : -1;
    if (index < 0 || !grid) return;
    centreSpanIn(grid, shown.at(index + leads), view === 'list' ? LIST.row.wide : cellW, 'y');
    revealed();
  }, [revealing, items, revealed, shown, leads, view, cellW]);

  /** A press on a card: arming one alone folds the explorer, as taking a blueprint from the library does;
   *  a Ctrl press, which picks several, and putting one down keep it open. */
  const press = (id: string, multi: boolean) => {
    const arming = !isSelected(id);
    model.toggleItem(id, multi);
    if (arming && !multi) fold();
  };
  const pressPatch = () => {
    const arming = !patch!.selected;
    patch!.onToggle();
    if (arming) fold();
  };
  /** A card carried out folds the explorer so the map is free; however the carry ends, on the map or
   *  put back, the explorer unfolds again, as Blueprint's does, where Objects is still open. */
  const carry = (carried: boolean) => {
    // The owner keeps the explorer mounted, committed before the fold and let go only after it
    // unfolds again: the store's update renders at once, and unmounting the carried card ends its carry.
    if (carried) { setReachedId(null); flushSync(() => onCarry(true)); fold(); } else { unfoldObjectShelf(true); onCarry(false); }
  };
  const named = (id: string, selected: boolean) => touch || (reachedId ? reachedId === id : selected);
  const onReach = (id: string) => (at: unknown) => setReachedId((was) => (at ? id : was === id ? null : was));
  const title = model.searching ? t('shelf.search') : t(model.tabs.find((tab) => tab.id === model.tab)?.labelKey ?? 'shelf.tab_all');

  return (
    <ExplorerFrame height={height} piece={piece} attrs={{ ...helpTargetAttr('objects'), 'data-testid': 'objects-explorer' }}
      nav={(
        <ExplorerNav label={t('mode.object')} barPiece={piece('nav-bar')}>
          {model.tabs.map((tab) => {
            const active = !model.searching && model.tab === tab.id;
            return (
              <ExplorerEntry key={tab.id} role="tab" piece={{}} {...categoryPieces(piece, tab.id, active)} label={t(tab.labelKey)}
                count={holds.get(tab.id) ?? 0} active={active} onPress={() => model.selectTab(tab.id)} />
            );
          })}
        </ExplorerNav>
      )}
      title={title} count={t('shelf.count', { n: items.length })} gap={gap}
      controls={(
        <>
          {touch ? (
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap, flex: 'none', height: size }}>
              <span {...under.attrs} {...piece('brush', undefined, SEARCH_RIDE)} style={{ display: 'flex', flex: 'none', ...under.style }}>
                <ShelfBrushButton size={size} paints={model.paints} />
              </span>
              <span aria-hidden style={{ width: size, flex: 'none' }} />
              {/* The round button is the search piece the brush button rides, as the field is with a mouse. */}
              <ShelfSearchPill size={size} open={searchShown} onOpenChange={setSearchOpen} query={model.query} setQuery={model.setQuery}
                reduced={reduced} style={{ top: 0 }} attrs={piece('search')} />
            </div>
          ) : (
            // The brush button and the field are one group, as on the shelf: the pill the button grows
            // into takes its room from the field, so the group keeps its width (EDIT-64).
            <div style={{ display: 'flex', alignItems: 'center', gap, flex: '0 1 auto', width: size + gap + SEARCH.w, minWidth: size + gap + SEARCH.h * 3 }}>
              <span {...piece('brush')} style={{ display: 'flex', flex: 'none' }}>
                <ShelfBrushButton size={size} paints={model.paints} expands={{ room: SEARCH.w - SEARCH.h }} />
              </span>
              <ShelfSearchField value={model.query} onChange={model.setQuery} ariaLabel={t('shelf.search')} placeholder={t('shelf.search_ph')}
                wrapAttrs={{ ...helpTargetAttr('search'), ...piece('search') }}
                wrapStyle={{ flex: '1 1 0', minWidth: SEARCH.h, width: 'auto', pointerEvents: 'auto' }} />
            </div>
          )}
          <ViewSwitch view={view} onChange={setView} height={size} piece={piece} idPrefix="objects-view" />
          <FoldButton size={size} onFold={fold} piece={piece('unfold', undefined, SQUARE_RIDE)} testId="shell-objects-fold" />
        </>
      )}
      view={(
        <div {...{ [OBJECTS_VIEW_ATTR]: '' }} style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0, minWidth: 0 }}>
          {items.length === 0 && !patch ? <NoMatch model={model} style={{ flex: '1 1 auto' }} /> : view === 'list' ? (
            <>
              <ListHeadRow columns={LIST_COLUMNS} piece={piece('list-head')}>
                <span />
                <HeadLabel label={t('blueprint.col_name')} />
                <HeadLabel label={t('selection.size')} />
                <HeadLabel label={t('selection.load')} />
                <HeadLabel label={t('selection.placed')} />
              </ListHeadRow>
              <ScrollerWithBar bar={scroll.bar} flex="1 1 auto" piece={piece('view-bar')}>
              <div ref={gridRef} {...scroll.row} data-testid="objects-explorer-cards" className="pw-noscroll" style={{
                position: 'relative', flex: '1 1 auto', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain',
                pointerEvents: 'auto', display: 'flex', flexDirection: 'column', ...fade,
              }}>
                <div aria-hidden style={{ flex: 'none', height: shown.before }} />
                {patch && shown.start === 0 ? (
                  <ListRowFrame id={PATCH} label={t('smart.patch')} chosen={patch.selected} upright={false} columns={LIST_COLUMNS} piece={piece} onPress={pressPatch}
                    attrs={shown.mark(0)}>
                    <span {...piece(itemPiece(null))} style={{ display: 'flex', width: LIST.thumb.w, justifyContent: 'center' }}>
                      <SmartCardPicture side={LIST.thumb.h} />
                    </span>
                    <ListCell text={t('smart.patch')} role="label" color={ON_DARK} weight={800} piece={piece(`row:${PATCH}:name`)} />
                  </ListRowFrame>
                ) : null}
                {kept.map((item, i) => {
                  const name = localizedName(item.name, locale);
                  return (
                    <ListRowFrame key={item.id} id={item.id} label={name} chosen={isSelected(item.id)} upright={false} columns={LIST_COLUMNS} piece={piece}
                      attrs={{ 'data-catalog-id': item.id, ...shown.mark(indexOf(i)) }} onPress={(e) => press(item.id, e.ctrlKey || e.metaKey)}>
                      <span {...piece(itemPiece(item.id))} style={{ display: 'flex', width: LIST.thumb.w, justifyContent: 'center' }}>
                        <ItemPicture item={item} side={LIST.thumb.h} />
                      </span>
                      <ListCell text={name} role="label" color={ON_DARK} weight={800} piece={piece(`row:${item.id}:name`)} />
                      <ListCell text={`${item.width}×${item.height}`} role="chip" color={DETAIL_INK} piece={piece(`row:${item.id}:size`)} />
                      <ListCell text={formatLoad(locale, item.loadValue, item.loadUnknown)} role="chip" color={DETAIL_INK} piece={piece(`row:${item.id}:load`)} />
                      <ListCell text={String(counts?.get(item.id) ?? 0)} role="chip" color={DETAIL_INK} piece={piece(`row:${item.id}:placed`)} />
                    </ListRowFrame>
                  );
                })}
                <div aria-hidden style={{ flex: 'none', height: shown.after }} />
              </div>
              </ScrollerWithBar>
            </>
          ) : (
            <ScrollerWithBar bar={scroll.bar} flex="1 1 auto" piece={piece('view-bar')}>
            <div
              ref={gridRef}
              {...scroll.row}
              data-testid="objects-explorer-cards"
              className="pw-noscroll"
              style={{
                position: 'relative', flex: '1 1 auto', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain',
                pointerEvents: 'auto', ...fade, ...swap.clip,
              }}
            >
              <motion.div
                key={reelKey}
                {...swap.reel}
                style={{
                  display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${cellW}px, 1fr))`, gridAutoRows: cellHeight(px(ROW.card)),
                  columnGap: EXPLORER.card, rowGap: ROW_GAP,
                  justifyItems: 'center', alignContent: 'start', padding: bleed, paddingTop: bleed + shown.before, paddingBottom: bleed + shown.after,
                }}
              >
                <ScaleProvider value={scale * EXPLORER_CARD}>
                  {patch && shown.start === 0 ? (
                    <ShelfGridCell key={PATCH} name={t('smart.patch')} shown={named(PATCH, patch.selected)} piece={{ ...piece(itemPiece(null)), ...shown.mark(0) }}>
                      <SmartCard selected={patch.selected} onToggle={pressPatch} onReach={onReach(PATCH)} />
                    </ShelfGridCell>
                  ) : null}
                  {kept.map((item, i) => {
                    const selected = isSelected(item.id);
                    return (
                      <ShelfGridCell key={item.id} name={localizedName(item.name, locale)} shown={named(item.id, selected)}
                        piece={{ ...piece(itemPiece(item.id)), ...shown.mark(indexOf(i)) }}>
                        <ItemCard item={item} placed={counts?.get(item.id) ?? 0} selected={selected} onToggle={(multi) => press(item.id, multi)}
                          onReach={onReach(item.id)} carries pan="y" onCarry={carry} lazyArt />
                      </ShelfGridCell>
                    );
                  })}
                </ScaleProvider>
              </motion.div>
            </div>
            </ScrollerWithBar>
          )}
        </div>
      )}
    />
  );
}
