/**
 * What both shapes of the object shelf show: the tab, the query, the items they leave, the
 * planting card and a card a reveal asked for, with the heading and the no-match line drawn from them.
 * Each shape keeps its own reach, carry and scroll state.
 */
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type MutableRefObject } from 'react';
import { disarmOutsideTab, showPlanting } from '../../../../editor/editing/object-shelf';
import type { ShelfTabId } from '../../../../config/catalog/categories';
import type { CatalogItem } from '../../../../core/model/types';
import { useLocale, useT } from '../../../../i18n/context';
import { catalogSearchTerms } from '../../../../i18n/terms/search-terms';
import { getObjectIndex } from '../../../../state/object-index';
import { objectShelfView, openingTab, revealingCard, shelfItems, type ShelfView } from '../../../../state/object-shelf-view';
import { useEditorStore } from '../../../../state/store';
import { armedItemOf, armedMacroOf, armedPicksOf } from '../../../../state/editing/edit-mode';
import { macroForShelfCategory } from '../../../../tools/macros/facts';
import { useUiPreview } from '../../../design/preview';
import { btnReset, cursors, radii } from '../../../design/styles';
import { PLATE, PLATE_INK } from '../../../design/tokens';
import { ActionButton } from '../../../primitives/ActionButton';
import { useMapRevision } from '../../../session/use-map-revision';
import { BarText } from '../bar-atoms';
import { ShelfTabs } from '../ShelfTabs';
import { useRunCommand } from '../../use-shell-commands';
import type { Pieces } from '../explorer/unfold-pieces';
import { MORPH_OVER_ATTR } from '../../../primitives/morph';

/**
 * `only` narrows the row to the items a caller can use; `pick` makes the shelf a chooser that reports an
 * item and arms nothing.
 */
export interface ObjectShelfProps {
  only?: (item: CatalogItem) => boolean;
  pick?: { current: string | null; onPick: (catalogId: string) => void };
  /** A query the pictured shelf shows as typed, standing in for the field's own state; the live
   *  shelf never passes this and keeps typing into its own. */
  posedQuery?: string;
  /** The whole row while a planet session is open, in place of the catalog's tabs and search. */
  source?: () => CatalogItem[];
  /** The tab the shelf was left on, kept by a caller that unmounts the shelf within one visit to the mode. */
  leftTab?: MutableRefObject<ShelfTabId | null>;
}

export interface ObjectShelfModel {
  pick: ObjectShelfProps['pick'];
  tab: ShelfTabId;
  /** What the rows rank and show: the posed query, else the field's. */
  query: string;
  setQuery: (query: string) => void;
  /** A planet session's row, which has no categories and no search. */
  sourced: boolean;
  searching: boolean;
  items: readonly CatalogItem[];
  /** The tabs that still hold something under `only`; a sourced row has none. */
  tabs: ShelfView['tabs'];
  selectTab: (tab: ShelfTabId) => void;
  counts: ReadonlyMap<string, number> | null;
  selectedItemId: string | null;
  armedMacro: string | null;
  /** Whether the brush button stands in the names' row: on the live shelf rather than a chooser's or a planet session's. */
  brushes: boolean;
  /** Whether some item the row shows can be painted (`placesOneAtATime`); where none can, the button is unavailable. */
  paints: boolean;
  /** The planting card, where this row offers one. */
  patch: { selected: boolean; onToggle: () => void } | null;
  isSelected: (catalogId: string) => boolean;
  /** A press on a card; `multi` (Ctrl or Cmd held) adds it to the armed items or takes it out. */
  toggleItem: (catalogId: string, multi?: boolean) => void;
  /** The card a reveal asked for, once the row it stands in is the one showing, and the call that it was. */
  revealing: string | null;
  revealed: () => void;
}

export function useObjectShelf({ only, pick, posedQuery, source, leftTab }: ObjectShelfProps): ObjectShelfModel {
  const locale = useLocale();
  const selectedItemId = useEditorStore(armedItemOf);
  const picks = useEditorStore(armedPicksOf);
  const armedMacro = useEditorStore(armedMacroOf);
  const gridState = useEditorStore((s) => s.gridState);
  const eventBus = useEditorStore((s) => s.eventBus);
  const sourced = useEditorStore((s) => !!s.planetSession) && !!source;
  const run = useRunCommand();

  const [tab, setTab] = useState<ShelfTabId>(
    () => openingTab({ itemId: selectedItemId, macro: armedMacro }, macroForShelfCategory, leftTab?.current),
  );
  useEffect(() => { if (leftTab) leftTab.current = tab; }, [leftTab, tab]);
  const [innerQuery, setInnerQuery] = useState('');
  const [pendingReveal, setPendingReveal] = useState(() => pick ? null : selectedItemId);
  useEffect(() => {
    if (pick) return;
    // A tab already holding the card keeps showing; else the card's own tab opens.
    const reveal = ({ catalogId }: { catalogId: string }) => {
      setTab((shown) => openingTab({ itemId: catalogId, macro: null }, macroForShelfCategory, shown));
      setInnerQuery('');
      setPendingReveal(catalogId);
    };
    eventBus.on('catalog-reveal', reveal);
    return () => eventBus.off('catalog-reveal', reveal);
  }, [eventBus, pick]);
  // The one point `query` is read from: a posed figure overrides it for both ranking and display,
  // and the field itself keeps typing into `innerQuery` untouched, so the live shelf never sees it.
  const query = posedQuery ?? innerQuery;

  // Counts are patched in place, so a placement needs only the once-a-frame map revision.
  useMapRevision(true, 'frame');
  const counts = gridState ? getObjectIndex(gridState).countByCatalog : null;

  // The row re-renders per card hover and per scroll tick; the catalog ranking only owes the
  // renders where its own inputs moved.
  const all = useMemo(
    () => (sourced ? source!() : shelfItems(query, tab, locale, catalogSearchTerms(locale))),
    [sourced, source, query, tab, locale],
  );
  const chooser = !!pick;
  const { items, tabs, searching, patchId, brushes, paints } = useMemo(
    () => objectShelfView({ query, tab, all, ...(only ? { only } : {}), chooser, sourced, patchOf: macroForShelfCategory }),
    [query, tab, all, only, chooser, sourced],
  );
  // The Smart Build key arms the planting card this row shows; a pictured shelf shows it none.
  const pictured = useUiPreview();
  useEffect(() => (patchId && !pictured ? showPlanting(patchId) : undefined), [patchId, pictured]);
  const revealing = revealingCard(pendingReveal, query, tab);
  const revealed = useCallback(() => setPendingReveal(null), []);

  return {
    brushes, paints,
    pick, tab, query, setQuery: setInnerQuery, sourced, searching, items, tabs, counts, selectedItemId, armedMacro,
    selectTab: (next) => {
      setInnerQuery('');
      setTab(next);
      // Switching tab puts down an armed item or planting card the new row does not hold; a tab holding
      // the armed item is how the shelf reopens on it.
      disarmOutsideTab(next);
    },
    patch: patchId ? { selected: armedMacro === patchId, onToggle: () => run('objects.planting', { macro: patchId }) } : null,
    isSelected: (id) => (pick ? pick.current === id : picks.includes(id)),
    toggleItem: (id, multi = false) => {
      // A chooser reports. Arming here would put the map under a placement cursor and light the
      // object block, for a press that was answering a generator's question.
      if (pick) { pick.onPick(id); return; }
      run('objects.arm', multi ? { item: id, add: true } : { item: id });
    },
    revealing, revealed,
  };
}

/** What category `id`'s name, and while it is chosen its mark, wear as pieces of the wide shelf's
 *  unfolding: each name travels on its own between its tab and its list entry, scaling between the two
 *  sizes, and the chosen tab's mark becomes the chosen entry's plate. A name the tab row has scrolled
 *  out of sight, or the list out of its view, arrives and leaves at its place in the other, since a
 *  lifted morph never carries a piece its scroller cuts off (`primitives/morph.ts`). */
export function categoryPieces(piece: Pieces, id: ShelfTabId, chosen: boolean): {
  labelPiece: Record<string, string>; markPiece?: Record<string, string>;
} {
  // A name and its mark cross the cards' paths between the row and the list, so they travel over them.
  const over = (marks: Record<string, string>) => (Object.keys(marks).length > 0 ? { ...marks, [MORPH_OVER_ATTR]: '' } : marks);
  return { labelPiece: over(piece(`category:${id}`)), ...(chosen ? { markPiece: over(piece('category-mark', 'fill')) } : {}) };
}

/** The tab names; a narrowed shelf shows only the tabs it still has items in. `piece`, on the wide
 *  shelf, marks them as pieces of its unfolding. */
export function ShelfCategoryTabs({ model, piece }: { model: ObjectShelfModel; piece?: Pieces }) {
  const t = useT();
  return (
    <ShelfTabs
      label={t('mode.object')}
      tabs={model.tabs.map((tab) => ({
        id: tab.id, label: t(tab.labelKey), ...(piece ? categoryPieces(piece, tab.id, !model.searching && model.tab === tab.id) : {}),
      }))}
      active={model.searching ? null : model.tab}
      onSelect={model.selectTab}
    />
  );
}

/** The line a search that matched nothing leaves, with the way to clear it. */
export function NoMatch({ model, style }: { model: ObjectShelfModel; style: CSSProperties }) {
  const t = useT();
  return (
    <div style={{ pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, ...style }}>
      <BarText role="note" onMap>
        {t('shelf.no_match', { q: model.query.trim() })}
      </BarText>
      <ActionButton
        interaction="tile"
        onClick={() => model.setQuery('')}
        style={{
          ...btnReset, cursor: cursors.clickable, pointerEvents: 'auto',
          display: 'flex', alignItems: 'center', padding: '6px 20px',
          borderRadius: radii.pill, background: PLATE,
        }}
      >
        <BarText role="action" color={PLATE_INK}>{t('shelf.clear_search')}</BarText>
      </ActionButton>
    </div>
  );
}
