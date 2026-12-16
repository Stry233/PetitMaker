/*
 * The object shelf: tabs, bilingual search and a scrolling card row. Selection is edit state;
 * searching clears the tab; hovered names draw outside the clipping row at their card's scrolled place,
 * and in touch mode, which has no hover, every card's name stands over it inside the row.
 * On a wide window the live shelf's square at the row's end unfolds it in place into its explorer
 * (`ObjectExplorer.tsx`, `explorer/UnfoldingShelf.tsx`), as the Blueprint strip unfolds.
 * On an upright window it is the dark panel the bar raises: the tabs and a search button over a grid
 * of cards, folding to the armed card once one is armed so the map is free. While a finger carries a
 * card off the row, the band shows only the line saying a release over it puts the card back.
 */
import type { MotionId } from '../../../design/motion/registry';
import { ShelfSearchField } from '../shelf/ShelfSearchField';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { useScrollRow } from '../../../primitives/scroll/use-scroll-row';
import { useSwapReel } from '../../../primitives/motion/use-swap-clip';
import { ScaleProvider, usePx } from '../../../design/scale';
import { roleSize } from '../../../design/text-weight';
import { RAIL, SHELF_SCALE, SHELF_TABS } from '../../units';
import { CardNameBubble, TILE_NAME_H, type CardNameReach } from '../shelf/CardNameBubble';
import { useTouchMode } from '../../../design/input-mode';
import { centreSpanIn } from '../shelf/row-scroll';
import { useBarSurface } from '../upright/bar-panel';
import { CarryCancel } from '../shelf/CarryCancel';
import { ItemCard, SmartCard } from './ItemCard';
import { UprightObjectPanel } from './UprightObjectPanel';
import { ShelfBrushButton } from './ShelfBrushButton';
import { ROW, SCROLL, SEARCH, SHELF_BOX, searchFolds, tabRowGap, twoNamesWide } from '../shelf/object-shelf';
import { ShelfSearchPill, underOpenSearch } from '../shelf/ShelfSearchPill';
import { plateShapeEdge } from '../../../design/tokens';
import { PAIR_GAP } from '../shelf/shelf-card';
import { useEditorStore } from '../../../../state/store';
import { unfoldObjectShelf } from '../../../../editor/editing/object-shelf';
import { ExplorerKept, UnfoldingShelf } from '../explorer/UnfoldingShelf';
import { UnfoldSquare, unfoldSquareBox } from '../explorer/ExplorerFrame';
import { usePieces } from '../explorer/unfold-pieces';
import { ObjectExplorer, explorerFirstScreen, itemPiece, objectsViewIn, type ExplorerViewKind } from './ObjectExplorer';
import { preloadIcons } from '../../../primitives/media/IconImage';
import { iconArt } from '../../../../assets/icon-urls';
import { NoMatch, ShelfCategoryTabs, useObjectShelf, type ObjectShelfModel, type ObjectShelfProps } from './use-object-shelf';
import { useFrameZoom } from '../../use-frame-zoom';
import { useFrameLayout, usePlanGlide, useRailClearance } from '../../frame-layout';
import { LANDSCAPE_BAR } from '../../frame-plan';
import { cssMotion } from '../../../design/motion';
import { useAfterMotion } from '../../../primitives/motion/use-after-motion';
import { ShelfScrollbar, useShelfScrollbar } from '../shelf/ShelfScrollbar';
import { TAB_ROW, namesIndent } from '../shelf/ShelfTabs';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { useObservedSize } from '../../../primitives/render/use-observed-size';
import { useMorph, useMorphGroup } from '../../../primitives/morph';
import { useWindowRange } from '../../../primitives/scroll/use-window-range';

/** The card row's id, which its scrollbar names as what it scrolls. */
const ROW_ID = 'shell-shelf-row';

/** How the wide shelf unfolds into its explorer and folds back. */
export const OBJECT_UNFOLD: MotionId = 'objects.explorer.unfold';

/** Past the search grow motion's length before the round button stands in for the folded field, in ms. */
const SEARCH_ROUND_SLACK_MS = 50;

/** The shelf under its own scale; the body reads `usePx` for its own measurements, so the scale wraps it. */
export function ObjectShelf(props: ObjectShelfProps = {}) {
  return (
    <ScaleProvider value={SHELF_SCALE}>
      <ObjectShelfBody {...props} />
    </ScaleProvider>
  );
}

/** One model, drawn as the upright panel or as the wide row; only the shape showing runs its hooks. */
function ObjectShelfBody(props: ObjectShelfProps) {
  const model = useObjectShelf(props);
  const layout = useFrameLayout();
  return layout?.shape === 'portrait' ? <UprightObjectPanel model={model} /> : <WideObjectShelf model={model} />;
}

/** The shelf on a wide window: the row on the band, which the live shelf unfolds into its explorer and
 *  folds back; a chooser's or a planet session's row has no explorer. A card carried out of the
 *  explorer folds it and keeps it mounted out of sight until the carry ends, since the card holds the
 *  pointer. */
function WideObjectShelf({ model }: { model: ObjectShelfModel }) {
  const surface = useBarSurface('dark', { padRoot: false });
  const unfoldable = model.brushes;
  const unfolded = useEditorStore((s) => s.objectExplorer) && unfoldable;
  // Under the brush bar the explorer stands unfolded, out of sight and reach, so it folds to no press.
  const covered = useEditorStore((s) => s.objectBrushBar);
  const [carried, setCarried] = useState(false);
  // The row a fold brings back stands at once, its cards travelling in as pieces of the folding; the
  // row the mode opens on reels in as it always has.
  const [folded, setFolded] = useState(false);
  if (unfolded && !folded) setFolded(true);
  // The pictures of the cards an unfolding or a fold can carry load ahead, so each travels drawn.
  const layout = useFrameLayout();
  const { px } = usePx();
  const firstScreen = layout && unfoldable ? explorerFirstScreen(layout.width, layout.bar.unfold ?? layout.bar.height, px(ROW.card)) : 0;
  useEffect(() => {
    if (firstScreen === 0) return;
    void preloadIcons(model.items.slice(0, firstScreen).flatMap((item) => {
      const art = item.icon ? iconArt(item.icon) : undefined;
      return art ? [art] : [];
    }));
  }, [model.items, firstScreen]);
  // The explorer's grid or details list, kept while the mode stays open; a switch of it re-arranges the
  // open explorer, and anything else that changes is the unfolding.
  const [view, setView] = useState<ExplorerViewKind>('grid');
  const wasUnfolded = useRef(unfolded);
  useLayoutEffect(() => { wasUnfolded.current = unfolded; });
  return (
    <UnfoldingShelf surface={surface} unfolded={unfolded} change={unfolded ? `unfolded|${view}` : 'folded'}
      changing={() => (wasUnfolded.current !== unfolded ? 'unfold' : 'arrange')}
      unfold={OBJECT_UNFOLD} arrange={{ motion: 'objects.explorer.arrange', view: objectsViewIn }}
      {...(unfoldable ? { onPull: () => unfoldObjectShelf(true) } : {})}>
      {(height) => (
        <>
          {unfolded || carried ? (
            <ExplorerKept hidden={!unfolded} holds={carried}>
              <ObjectExplorer model={model} root={surface.root.ref} open={unfolded && !covered} height={height} onCarry={setCarried}
                view={view} setView={setView} />
            </ExplorerKept>
          ) : null}
          {unfolded ? null : <ObjectRow model={model} unfoldable={unfoldable} fromRest={folded} />}
        </>
      )}
    </UnfoldingShelf>
  );
}

/** The shelf's row on a wide window: the names and the field over one scrolling row of cards, and on
 *  the live shelf the square at its end that unfolds it. */
function ObjectRow({ model, unfoldable, fromRest }: { model: ObjectShelfModel; unfoldable: boolean; fromRest: boolean }) {
  const { px, scale } = usePx();
  const t = useT();
  const { pick, items, counts, searching, sourced, query, revealing, revealed } = model;
  const [reached, setReached] = useState<CardNameReach | null>(null);
  /** In touch mode, where nothing hovers and a held card carries, every card's name stands over it,
   *  in a line the row takes from the room above it, so the row's foot and the names' row stay put. */
  const touch = useTouchMode();
  const nameRoom = touch ? TILE_NAME_H : 0;
  /** A finger carries a card of the row: its contents stay mounted, out of sight, under the cancel line. */
  const [carrying, setCarrying] = useState(false);
  const carried = touch && carrying;
  const out: CSSProperties | null = carried ? { visibility: 'hidden' } : null;
  const zoom = useFrameZoom();
  const layout = useFrameLayout();
  const bar = layout?.bar ?? LANDSCAPE_BAR;
  const clearance = useRailClearance(SHELF_BOX.bottom, bar.tabsTop + roleSize('title') - SHELF_BOX.bottom);
  const right = layout ? layout.edgeRight + clearance : SHELF_BOX.right;
  const rowRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotionConfig() ?? false;

  const rowFade = useScrollRow(rowRef, { zoom, pointerEvents: 'auto' });
  const reelKey = searching ? 'search' : model.tab;
  const swap = useSwapReel(reelKey, { fromRest });
  const piece = usePieces();

  // A narrower result can leave the row scrolled past its end, and the hovered name's card is gone.
  // The wheel glides the row itself (`primitives/scroll/scroll-input.ts:wheelGlider`).
  const scroll = useShelfScrollbar(rowRef, { id: ROW_ID, content: [items.length, model.tab], reset: `${model.tab}|${query}` });
  const scrollLeft = scroll.offset;
  useEffect(() => setReached(null), [model.tab, query]);
  // Only the cards near the row's view stand in the page, the planting card first among them; the
  // window's width, before the row has one, is the window's.
  const leads = model.patch ? 1 : 0;
  const cards = useWindowRange(rowRef, {
    count: items.length + leads, axis: 'x', reset: reelKey,
    guess: layout ? { stride: px(ROW.card) + px(ROW.gap), lead: px(ROW.pad), per: 1, view: layout.width } : null,
  });

  useEffect(() => {
    const row = rowRef.current;
    const index = revealing ? items.findIndex((item) => item.id === revealing) : -1;
    if (index < 0 || !row) return;
    centreSpanIn(row, cards.at(index + leads), px(ROW.card), 'x');
    revealed();
  }, [revealing, items, revealed, cards, leads, px]);

  // Where the names start past the character the row is shortest, and a tab's gap of air keeps their
  // fade clear of the group.
  const groupLead = layout?.compact ? (bar.tabsLeft === undefined ? 0 : SHELF_TABS.gap) : SEARCH.inset;
  const namesRowRef = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // The row's width and the names' own, never the names' box, so what folding the field frees never feeds back into it.
  useObservedSize(() => namesRowRef.current, ([row]) => {
    if (!row || row.clientWidth === 0) return;
    const least = twoNamesWide(Array.from(row.querySelectorAll<HTMLElement>('[role="tab"]'), (tab) => tab.offsetWidth));
    setFolded((was) => searchFolds(was, { row: row.clientWidth, lead: groupLead, least }));
  }, [t, model.tabs, groupLead, sourced]);
  const folds = folded && !sourced;
  useEffect(() => { if (!folds) setSearchOpen(false); }, [folds]);
  // The field shrinks into the round button, or grows back out of it, in one motion: the group's width
  // glides and the button stands in for the field once it is round. The first fold a mount lands on,
  // reduced motion and a typed query take the new shape at once.
  const [glides, setGlides] = useState(false);
  useEffect(() => {
    if (typeof requestAnimationFrame !== 'function') return undefined;
    const frame = requestAnimationFrame(() => setGlides(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const [round, setRound] = useState(false);
  const atOnce = !glides || reduced || query !== '';
  useEffect(() => { if (!folds) setRound(false); }, [folds]);
  // A width that does not change fires no transition end, so the motion's own length stands in for
  // it, with slack for the transition starting at the next style pass rather than at this commit.
  useAfterMotion(folds ? true : null, 'shelf.search.expand', atOnce, () => setRound(true), SEARCH_ROUND_SLACK_MS);
  const fieldShows = !folds || !round;
  // A query typed before the field folded stays in sight.
  const searchShown = folds && (searchOpen || query !== '');
  const under = underOpenSearch(searchShown, reduced);
  const named = touch ? null : reached;
  // Pieces of the chrome's morph as on every wide surface in the bar's place (`bar-panel.tsx:useBarSurface`),
  // a row each, since the names' indent past the character is the row's own and changes with the mode.
  const group = useMorphGroup();
  const tabsPiece = useMorph('shelf-tabs', 'span-start');
  const glide = usePlanGlide('frame.layout.adapt');
  const cardsPiece = useMorph('shelf-cards', 'span-start');
  const trackPiece = useMorph('shelf-track', 'span-start');
  // The square narrows where the row would leave room for fewer than three cards, as Generate's squares do.
  const cardH = px(ROW.card);
  const square = unfoldSquareBox(cardH, layout ? layout.width - right - SHELF_BOX.left < (cardH + px(ROW.gap)) * 3 : false, RAIL.button, PAIR_GAP);

  return (
    <div
      {...group}
      {...helpTargetAttr('objects')}
      style={{
        position: 'relative', width: '100%', boxSizing: 'border-box',
        display: 'flex', flexDirection: 'column', alignItems: 'stretch',
        padding: `0 ${right}px ${SHELF_BOX.bottom}px ${SHELF_BOX.left}px`,
        transition: glide(['padding-right']),
      }}
    >
      {carried ? <CarryCancel style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: bar.height }} /> : null}

      {/* The names and the search group are one row on the floor both shelves share, the group just past the last name. */}
      <div
        ref={namesRowRef}
        {...tabsPiece}
        style={{
          ...TAB_ROW, position: 'relative', marginBottom: Math.max(0, tabRowGap(bar.tabsTop) - nameRoom), marginLeft: namesIndent(bar),
          // One line always: the names scroll to absorb a long language, the field keeps its place.
          flexWrap: 'nowrap', ...out,
        }}
      >
        {/* Folded, the names take the row up to the group, so the group stands at its end, where the pill opens from. */}
        <div {...under.attrs} style={{ display: 'flex', alignItems: 'flex-end', minWidth: 0, flex: folds ? '1 1 auto' : '0 1 auto', ...under.style }}>
          <ShelfCategoryTabs model={model} piece={piece} />
        </div>

        {/* The brush button and the field are one group, the button first, as wide as the field alone
            was; a pill the button grows into takes its room from the field, so the group keeps its width.
            Folded, the field is a round search button that grows over the row into the field (UI-28). */}
        {sourced ? null : (
          <div
            onTransitionEnd={(e) => { if (e.target === e.currentTarget && e.propertyName === 'width' && folds) setRound(true); }}
            style={{
              flex: 'none', display: 'flex', alignItems: 'center', gap: SEARCH.group.gap,
              width: folds ? 2 * SEARCH.h + SEARCH.group.gap : SEARCH.group.w, maxWidth: folds ? undefined : '45%',
              transition: glides ? cssMotion('shelf.search.expand', ['width'], reduced) : 'none',
              marginLeft: groupLead,
              // The row's own bottom edge is the mark's, and the group stands off the names' ink
              // above it (`SEARCH.bottom`), not off the line box that carries them.
              marginBottom: SEARCH.bottom,
            }}
          >
            {/* A chooser's row keeps the button's place empty, so the field never moves (EDIT-64). */}
            {model.brushes
              ? <span {...under.attrs} {...piece('brush')} style={{ flex: 'none', display: 'flex', ...under.style }}>
                <ShelfBrushButton size={SEARCH.h} paints={model.paints} {...(folds ? {} : { expands: { room: SEARCH.w - SEARCH.h } })} />
              </span>
              : <span aria-hidden style={{ flex: 'none', width: SEARCH.h }} />}
            {fieldShows ? <ShelfSearchField
              wordsHidden={folds}
              value={query}
              onChange={model.setQuery}
              ariaLabel={t('shelf.search')}
              // The drawing writes the placeholder with a trailing ellipsis, which invites typing. It
              // is not part of the field's name, so a reader hears "Search" and not the dots.
              placeholder={t('shelf.search_ph')}
              wrapStyle={{ flex: '1 1 0', minWidth: SEARCH.h, width: 'auto', pointerEvents: 'auto' }}
              wrapAttrs={{ ...helpTargetAttr('search'), ...piece('search') }}
            /> : null}
          </div>
        )}
        {folds && round ? (
          <ShelfSearchPill size={SEARCH.h} open={searchShown} onOpenChange={setSearchOpen} query={query}
            setQuery={model.setQuery} reduced={reduced} style={{ bottom: SEARCH.bottom, boxShadow: plateShapeEdge() }} />
        ) : null}

      </div>

      <div
        {...cardsPiece}
        style={{
          position: 'relative', display: 'flex', alignItems: 'center',
          marginBottom: SHELF_BOX.rowGap, ...out,
        }}
      >
        <div
          {...scroll.row}
          ref={rowRef}
          className="pw-noscroll"
          style={{
            // Positioned, so a card's `offsetLeft` is measured from the row's own content box and
            // the name above it needs nothing but the scroll offset to follow it.
            position: 'relative', flex: '1 1 auto', minWidth: 0,
            display: 'flex', alignItems: 'center',
            boxSizing: 'border-box', padding: `${px(ROW.pad) + nameRoom}px ${px(ROW.pad)}px ${px(ROW.pad)}px`,
            height: px(ROW.card + 2 * ROW.pad) + nameRoom,
            ...rowFade,
          }}
        >
          {/*
            The cards arrive from the right as one reel on a tab swap, keyed so it plays; a search is one key, so
            typing never replays it. The reel and the box it travels in are unpositioned, so card offsets still
            measure from the row.
          */}
          <div style={{ display: 'flex', flex: 'none', ...swap.clip }}>
            <motion.div
              key={reelKey}
              {...swap.reel}
              style={{ display: 'flex', alignItems: 'center', gap: px(ROW.gap), flex: 'none', paddingLeft: cards.before, paddingRight: cards.after }}
            >
              {/* The planting card stands first, only in the categories it plants and never in a search. */}
              {/* A narrowed shelf offers no planting card: a patch is not an item a caller can use. */}
              {model.patch && cards.start === 0 ? (
                <span {...piece(itemPiece(null))} {...cards.mark(0)} style={{ display: 'flex', flex: 'none' }}>
                  <SmartCard
                    selected={model.patch.selected}
                    onToggle={model.patch.onToggle}
                    onReach={setReached}
                    named={touch}
                  />
                </span>
              ) : null}
              {items.slice(Math.max(0, cards.start - leads), Math.max(0, cards.end - leads)).map((item, i) => (
                <span key={item.id} {...piece(itemPiece(item.id))} {...cards.mark(Math.max(cards.start, leads) + i)} style={{ display: 'flex', flex: 'none' }}>
                  <ItemCard
                    item={item}
                    placed={counts?.get(item.id) ?? 0}
                    selected={model.isSelected(item.id)}
                    onToggle={(multi) => model.toggleItem(item.id, multi)}
                    onReach={setReached}
                    carries={!pick}
                    onCarry={setCarrying}
                    lazyArt
                    named={touch}
                  />
                </span>
              ))}
            </motion.div>
          </div>
        </div>

        {/* The reached card's name in PC mode, in the gap the row keeps above it. It rises the last
            few pixels into place so it reads as coming off the tile rather than appearing over the map. */}
        <CardNameBubble
          reached={named ? { ...named, centre: named.centre - scrollLeft * scale } : null}
        />

        {items.length === 0 ? <NoMatch model={model} style={{ position: 'absolute', inset: 0 }} /> : null}

        {/* Expand acts on the whole shelf, so it stands outside the scroll, past the last card, level with the cards. */}
        {unfoldable ? (
          <div style={{ position: 'relative', flex: 'none', marginLeft: px(ROW.gap), marginTop: nameRoom, width: square.w, height: square.h, transition: glide(['width']) }}>
            <UnfoldSquare width={square.w} height={square.h} onUnfold={() => unfoldObjectShelf(true)} piece={piece} testId="shell-objects-unfold" />
          </div>
        ) : null}
      </div>

      <div
        ref={trackRef}
        {...trackPiece}
        {...piece('scrollbar')}
        style={{ position: 'relative', height: px(SCROLL.thumb.h), pointerEvents: 'none', ...out }}
      >
        <ShelfScrollbar {...scroll.bar} />
      </div>
    </div>
  );
}