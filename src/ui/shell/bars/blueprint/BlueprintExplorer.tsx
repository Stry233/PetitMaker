/**
 * The Blueprint strip unfolded on a wide window: the band standing window wide over the column and
 * the character's seat, the folders as a list down its left with their counts and Import under them,
 * and beside them the folder's title and the head's one family of round controls, New folder, Export,
 * the search, the view switch and the fold button, in touch mode a fingertip tall (`headFamily`) after
 * Select, the search folded into a round button, over the cards, as many to a line as fit and grown to fill it, led by New blueprint,
 * or the details list. A card or folder is handled directly: a right press on a card, or in
 * touch mode the one selected card's menu button, opens the card's menu, a right press or a hold on a
 * folder opens its own menu, and a carried card or stack is dropped on a folder or on the fold button,
 * which stands as the delete target while it is carried.
 * The parts both the wide and the upright explorer show live here too.
 */
import { useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { SUPPORTS_JSON_FILES } from '../../../../platform/build/edition';
import { showToast } from '../../../../platform/channels/toast-bus';
import { BLUEPRINT_ACCEPT } from '../../../../io/import/facts';
import { useTouchMode } from '../../../design/input-mode';
import { interactionProfilesFor, radii, SPACE, zCards } from '../../../design/styles';
import { ACTIVE, PLATE, PLATE_INK, rgbaOf } from '../../../design/tokens';
import { FolderIcon, GridIcon, ImportFileIcon } from '../../../primitives/marks/line-glyphs';
import { useScrollFade } from '../../../primitives/scroll/scroll-fade';
import { ScrollerWithBar, useShelfScrollbar } from '../shelf/ShelfScrollbar';
import { CONTROL_CLEARANCE, scrollBleed } from '../../../primitives/scroll/use-scroll-row';
import { useImportFlow } from '../../../chrome/modals/import/use-import-flow';
import { useFilePick } from '../../../primitives/controls/use-file-pick';
import { BarText } from '../bar-atoms';
import type { BarSurface } from '../upright/bar-panel';
import { SEARCH } from '../shelf/object-shelf';
import { ShelfSearchField } from '../shelf/ShelfSearchField';
import { ACTION_GROWS, BLUEPRINT_CARD_ASPECT, BlueprintCard, NewBlueprintCard, libraryCard } from './BlueprintCard';
import { usePx } from '../../../design/scale';
import { useFrameLayout } from '../../frame-layout';
import { ShareButton, MENU_SIDE, MenuCorner, NewFolderButton, useAsks, useFolderPress } from './blueprint-asks';
import { RoundPlateButton } from '../shelf/RoundPlateButton';
import { ICON_SHARE, ShelfSearchPill, underOpenSearch } from '../shelf/ShelfSearchPill';
import { BinSquare, SwapFace } from './BinSquare';
import { ListHead, ListRows } from './BlueprintList';
import { ViewSwitch } from '../explorer/ExplorerList';
import { useExplorerSelection } from './use-explorer-selection';
import { folderPieces, type BlueprintShelfModel } from './use-blueprint-shelf';
import { SEARCH_RIDE, SQUARE_RIDE, usePieces, type Pieces } from '../explorer/unfold-pieces';
import { ENTRY_GLYPH, ExplorerEntry, ExplorerFrame, ExplorerNav, FoldButton, gridBleed, headFamily } from '../explorer/ExplorerFrame';
import { BLUEPRINT_FOLDER_ATTR, BLUEPRINT_ORDER_ATTR, BLUEPRINT_SLOT_ATTR, CARRY_EDGE_ATTR, cardPiece, useReorderGlide, withSlot } from './use-blueprint-carry';
import { MorphOnChange } from '../../../primitives/motion/MorphOnChange';
import type { MorphFirst } from '../../../primitives/morph';
import { tourTargetAttr } from '../../../chrome/tour/steps';

/** The room the details list leaves past a row's sides: half a hovered row's growth, as a share of the
 *  list's width, which the rows fill. */
const ROW_BLEED = `calc(${((interactionProfilesFor('pc').row.whileHover.scale - 1) / 2) * 100}% + ${CONTROL_CLEARANCE} + 1px)`;

/** The padding round the cards in the view, in css px: the chosen ring stands out past a card and
 *  stays inside the scroll. */
export const VIEW_BLEED = SPACE[4];

/** The gap between the library's cards, along a line and between lines alike, in css px. */
const CARD_GAP = SPACE[6];

/** How many cards stand on a line of the library's grid `width` css px wide, and how wide each, for cards
 *  no narrower than `least`: as many as fit at that width a `CARD_GAP` apart, grown so the line fills
 *  the width, at least one. */
export function libraryLine(width: number, least: number): { columns: number; card: number } {
  const columns = Math.max(1, Math.floor((width + CARD_GAP) / (least + CARD_GAP)));
  return { columns, card: (width - (columns - 1) * CARD_GAP) / columns };
}

/** On the explorer's cards or details list with its head: what its view, folder or search re-arranges
 *  (`use-blueprint-shelf.ts:useShelfChange`), while the folders and the head's controls stand still. */
const EXPLORER_VIEW_ATTR = 'data-blueprint-view';

/** The id of the scroller holding the cards or the details list, which its bar names. */
const VIEW_ID = 'blueprint-explorer-view';

/** The explorer's cards or details list inside `root`, or null where it stands folded. */
export const explorerViewIn = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>(`[${EXPLORER_VIEW_ATTR}]`);

/** The large-icons and details switch. */
export function BlueprintViewSwitch({ model, height, piece }: { model: BlueprintShelfModel; height: number; piece: Pieces }) {
  return <ViewSwitch view={model.view} onChange={model.setView} height={height} piece={piece} idPrefix="blueprint-view" />;
}

/** Under touch, Select turns on the tick circles for picking several, and becomes Done: a word on the
 *  head family's plate at its `size`, in the search's type role, standing on the view switch's yellow
 *  plate while it is on. */
export function PickButton({ model, size, piece }: { model: BlueprintShelfModel; size: number; piece: Pieces }) {
  const t = useT();
  return (
    <span {...piece('pick', undefined, SEARCH_RIDE)} style={{ display: 'flex', flex: 'none' }}>
      <RoundPlateButton size={size} width="auto" aria-pressed={model.picking} fill={model.picking ? ACTIVE : PLATE}
        onClick={() => model.setPicking(!model.picking)} style={{ alignItems: 'center', justifyContent: 'center' }}>
        <BarText role="lead" color={PLATE_INK}>{t(model.picking ? 'blueprint.pick_done' : 'blueprint.pick')}</BarText>
      </RoundPlateButton>
    </span>
  );
}

/**
 * The cards no narrower than the library's least (`libraryCard`), as many to a line as fit a fixed gap
 * apart and grown to fill it (`libraryLine`), or the details list, scrolling down; a press picks as
 * `use-explorer-selection.ts` says, and a mouse dragged over the grid's empty space draws a box.
 */
export function ExplorerView({ model, upright, piece, style }: {
  model: BlueprintShelfModel;
  upright: boolean;
  piece: Pieces;
  style?: CSSProperties;
}) {
  const t = useT();
  const touch = useTouchMode();
  const card = libraryCard(useFrameLayout(), usePx().scale).w;
  const ref = useRef<HTMLDivElement>(null);
  const fade = useScrollFade(ref, 'y');
  const { press, area, box } = useExplorerSelection(model, model.order, touch);
  const asks = useAsks();
  const list = model.view === 'list';
  const glide = useReorderGlide(model.carry, list ? 'list' : 'grid', model.sort, ref);
  const scroll = useShelfScrollbar(ref, { id: VIEW_ID, axis: 'y', content: [model.records.length, model.view], reset: '' });
  return (
    <div {...{ [EXPLORER_VIEW_ATTR]: '' }} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, ...style }}>
      {list && !upright ? <ListHead model={model} piece={piece} /> : null}
      <ScrollerWithBar bar={scroll.bar} label={t('blueprint.scrollbar')} flex="1 1 auto" piece={piece('view-bar')}>
      <div
        ref={ref}
        {...scroll.row}
        data-testid="blueprint-explorer-cards"
        className="pw-noscroll"
        {...{ [BLUEPRINT_ORDER_ATTR]: list ? 'list' : 'grid' }}
        {...(list ? {} : area)}
        style={{
          position: 'relative', flex: '1 1 auto', minHeight: 0, minWidth: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain',
          pointerEvents: 'auto', ...fade,
          // A hovered row grows by a share of its width, so the list leaves that share past its sides.
          ...(list ? { display: 'flex', flexDirection: 'column', ...scrollBleed({ top: CONTROL_CLEARANCE, bottom: CONTROL_CLEARANCE, left: ROW_BLEED, right: ROW_BLEED }) }
            : // The tracks `libraryLine` lays out: as many as fit at the least card, sharing the width.
              { display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${card}px, 1fr))`, gap: CARD_GAP, alignContent: 'start', ...gridBleed(card, VIEW_BLEED, ACTION_GROWS) }),
        }}
      >
        <MorphOnChange<MorphFirst> {...glide}>
          {list ? <ListRows model={model} upright={upright} onPress={press} piece={piece} />
            : [<div key="new" {...piece('new-card')} style={{ minWidth: 0 }}><NewBlueprintCard onPress={model.newBlueprint} /></div>,
              ...withSlot(model.carry.slot, 'grid', model.records.map((r) => {
                const chosen = model.selected.includes(r.id);
                return (
                  <div key={r.id} {...piece(cardPiece(r.id))} {...{ [BLUEPRINT_SLOT_ATTR]: r.id }} style={{ position: 'relative', zIndex: chosen ? zCards.chosen : 0, minWidth: 0 }}>
                    <BlueprintCard record={r} lifted={model.lifted} chosen={chosen} tick={model.picking}
                      onPress={(e: ReactMouseEvent) => press(r.id, e)} carry={{ lift: model.carry.lift, pan: 'y' }}
                      onRename={(anchor) => { model.select([r.id]); asks.rename(r.id, anchor); }}
                      onMenu={(anchor) => asks.itemsMenu(chosen ? model.selectedNow() : [r.id], anchor)} />
                    {model.menuOn === r.id ? <MenuCorner id={r.id} size={MENU_SIDE} /> : null}
                  </div>
                );
              }), <div style={{ minWidth: 0, aspectRatio: String(BLUEPRINT_CARD_ASPECT) }} />)]}
        </MorphOnChange>
        {box ? (
          <span aria-hidden style={{
            position: 'absolute', left: box.left, top: box.top, width: box.width, height: box.height, zIndex: zCards.over, pointerEvents: 'none',
            border: `2px solid ${ACTIVE}`, background: rgbaOf(ACTIVE, 0.14), borderRadius: radii.sm, boxSizing: 'border-box',
          }} />
        ) : null}
      </div>
      </ScrollerWithBar>
    </div>
  );
}

/** One entry of the folder list: a folder's entry is where a carried card drops in, and its own menu
 *  opens on a right press or a hold. */
function FolderEntry({ folder, target, ...entry }: Omit<Parameters<typeof ExplorerEntry>[0], 'attrs'> & { folder?: string }) {
  const press = useFolderPress();
  return <ExplorerEntry {...entry} {...(folder === undefined ? {} : { attrs: { [BLUEPRINT_FOLDER_ATTR]: folder, ...press(folder) }, target: !!target })} />;
}

/** Where a picked file goes: a blueprint file, a blueprint share image or a zip of them into the library,
 *  a file of another window's kind (a map's share image among them) on to that window, anything else
 *  refused with the import's own reason. */
const ROUTING = { map: 'hand', planet: 'hand', video: 'hand', unknown: 'refuse' } as const;

/** The folders down the left from the band's top: All and each folder with their counts, then Import. */
function FolderList({ model, piece }: { model: BlueprintShelfModel; piece: Pieces }) {
  const t = useT();
  const flow = useImportFlow({ routing: ROUTING, onRefused: () => showToast(t('blueprint.import_failed'), 'error') });
  const file = useFilePick({ accept: BLUEPRINT_ACCEPT, onFiles: (files) => { void flow.takeAll(files); } });
  const glyph = ENTRY_GLYPH;
  return (
    <ExplorerNav label={t('mode.blueprint')} listAttrs={tourTargetAttr('blueprint-folders')} barPiece={piece('nav-bar')} after={SUPPORTS_JSON_FILES ? (
      <>
        <FolderEntry piece={{ ...piece('import'), ...tourTargetAttr('blueprint-import') }} label={t('blueprint.import')} icon={<ImportFileIcon size={glyph} />}
          onPress={file.pick} />
        <input {...file.input} />
      </>
    ) : null}>
      {[null, ...model.folders].map((f) => {
        const active = !model.searching && model.folder === f;
        return (
          <FolderEntry key={f ?? ''} role="tab" piece={{}} {...folderPieces(piece, f, active)} label={f === null ? t('blueprint.all') : model.folderName(f)}
            icon={f === null ? <GridIcon size={glyph} /> : <FolderIcon size={glyph} />} count={model.countOf(f)}
            active={active} onPress={() => model.setFolder(f)}
            {...(f === null ? {} : { folder: f, target: model.carry.dropFolder === f })} />
        );
      })}
    </ExplorerNav>
  );
}

/** The fold control at the head's end, a round button as its neighbours are; the delete target while
 *  a card or stack is carried, the two crossfading where they stand at one size. */
function BlueprintFoldButton({ model, size, piece }: { model: BlueprintShelfModel; size: number; piece: Pieces }) {
  const glyph = Math.round(size * ICON_SHARE);
  const binning = model.carry.carrying !== null;
  const unfoldPiece = piece('unfold', undefined, SQUARE_RIDE);
  return (
    <div style={{ position: 'relative', flex: 'none', width: size, height: size }}>
      <SwapFace shown={binning} style={{ position: 'absolute', inset: 0 }}>
        <BinSquare over={model.carry.overBin} width={size} height={size} radius={radii.pill} glyph={glyph} {...(binning ? { piece: unfoldPiece } : {})} />
      </SwapFace>
      <SwapFace shown={!binning} style={{ position: 'absolute', inset: 0 }}>
        <FoldButton size={size} onFold={() => model.unfold(false)} piece={binning ? {} : unfoldPiece} testId="shell-blueprint-fold" />
      </SwapFace>
    </div>
  );
}

export function BlueprintExplorer({ model, surface, height }: { model: BlueprintShelfModel; surface: BarSurface; height: number }) {
  const t = useT();
  const touch = useTouchMode();
  const piece = usePieces();
  const reduced = useReducedMotionConfig();
  const { size, gap } = headFamily(SEARCH.h, touch);
  // In touch mode the search is a round button that opens into the field over the controls before it;
  // a query typed before stays in sight.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = touch && (searchOpen || model.query !== '');
  const under = underOpenSearch(searchShown, reduced);
  const title = model.folder === null ? t('blueprint.all') : model.folderName(model.folder);
  return (
    <ExplorerFrame height={height} piece={piece} attrs={{ ...surface.content.start, [CARRY_EDGE_ATTR]: '', 'data-testid': 'blueprint-explorer' }}
      nav={<FolderList model={model} piece={piece} />} title={title} count={t('blueprint.count', { n: model.records.length })} gap={gap}
      controls={(
        <>
          {touch ? (
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap, flex: 'none', height: size }}>
              <span {...under.attrs} style={{ display: 'flex', alignItems: 'center', gap, ...under.style }}>
                <PickButton model={model} size={size} piece={piece} />
                <NewFolderButton model={model} size={size} piece={piece('new-folder')} named />
                <ShareButton model={model} size={size} piece={piece('export', undefined, SEARCH_RIDE)} />
              </span>
              <span aria-hidden style={{ width: size, flex: 'none' }} />
              {/* The round button is the search piece the head's neighbours ride, as the field is with a mouse. */}
              <ShelfSearchPill size={size} open={searchShown} onOpenChange={setSearchOpen} query={model.query} setQuery={model.setQuery}
                reduced={reduced} style={{ top: 0 }} attrs={piece('search')} />
            </div>
          ) : (
            <>
              <NewFolderButton model={model} size={size} piece={piece('new-folder')} named />
              <ShareButton model={model} size={size} piece={piece('export', undefined, SEARCH_RIDE)} />
              <ShelfSearchField value={model.query} onChange={model.setQuery} ariaLabel={t('shelf.search')} placeholder={t('shelf.search_ph')}
                wrapAttrs={piece('search')} wrapStyle={{ flex: '0 1 auto', width: SEARCH.w, minWidth: SEARCH.h * 3, pointerEvents: 'auto' }} />
            </>
          )}
          <BlueprintViewSwitch model={model} height={size} piece={piece} />
          <BlueprintFoldButton model={model} size={size} piece={piece} />
        </>
      )}
      view={<ExplorerView model={model} upright={false} piece={piece} style={{ flex: '1 1 auto' }} />}
    />
  );
}
