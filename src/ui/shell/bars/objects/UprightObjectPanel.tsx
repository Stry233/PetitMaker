/**
 * The object shelf on an upright window: the dark panel the bar raises, with the tabs and a search
 * button over a grid of cards, each named while selected or reached for, and at all times in touch
 * mode, which has no hover. Arming a card folds the panel down to that card so the map is free; a
 * press on it opens the panel again. While a card
 * is carried the panel keeps only the line saying a release over it puts the card back; the rest
 * stays mounted out of sight, since the carried card holds the pointer.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { getCatalogItem } from '../../../../state/catalog';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import { ScaleProvider, TOUCH_TARGET, usePx } from '../../../design/scale';
import { useTouchMode } from '../../../design/input-mode';
import { cursors } from '../../../design/styles';
import { mapEdgeAttr } from '../../../primitives/map-edge';
import { SCROLL_FADE, useScrollFade } from '../../../primitives/scroll-fade';
import { withinStop } from '../../../primitives/scroll-geometry';
import { useWheelToHorizontal } from '../../../primitives/wheel-horizontal';
import { useSwapReel } from '../../../primitives/use-swap-clip';
import { MORPH_ANIMATION, MORPH_PIECE_ATTR, MORPH_STAND_IN_ATTR, snapshot } from '../../../primitives/morph';
import { easingCss, fadeShares, seconds } from '../../../design/motion';
import { MorphOnChange } from '../../../primitives/MorphOnChange';
import { useUiPreview } from '../../../design/preview';
import { SEAM_HANDLE, SeamHandle } from '../../../primitives/SeamHandle';
import { createSignal } from '../../../../core/base/signal';
import { helpTargetAttr } from '../../../session/help-targets';
import { useFrameLayout } from '../../frame-layout';
import { useFrameZoom } from '../../use-frame-zoom';
import { EDGE, SHELF_SCALE, UPRIGHT_SPACE } from '../../units';
import { BarText } from '../bar-atoms';
import { PanelTone, UPRIGHT_FOOT, useBarSurface } from '../bar-panel';
import { clipToBand } from '../ShelfBand';
import { CarryCancel } from './CarryCancel';
import { CARD_PAN_VAR, ItemCard, SmartCard } from './ItemCard';
import { CELL_NAME_H, ShelfGridCell } from './ShelfGridCell';
import { FOLDED_CARD, ROW, UPRIGHT_GRID, uprightCardFit } from './object-shelf';
import { ShelfSearchPill, underOpenSearch } from './ShelfSearchPill';
import { ShelfBrushButton } from './ShelfBrushButton';
import { centreSpanIn } from '../row-scroll';
import { useWindowRange, type WindowRange } from '../../../primitives/use-window-range';
import { TAB_MARK_DEPTH } from '../ShelfTabs';
import { nearestStop, useHandleFollow } from '../use-handle-follow';
import { NoMatch, ShelfCategoryTabs, type ObjectShelfModel } from './use-object-shelf';
import type { CatalogItem } from '../../../../core/model/types';


/** The planting card's key where an item's catalog id stands. */
const PATCH = 'patch';

/** The tabs and search row over the grid, in frame px. */
const UPRIGHT_HEAD_H = TOUCH_TARGET;

/** One grid cell's depth: the card and the name under it, in frame px at the shelf's scale. */
function uprightCellH(px: (n: number) => number): number {
  return px(ROW.card) + UPRIGHT_GRID.gap / 2 + CELL_NAME_H;
}

/** What an upright shelf panel stands around what its handle sizes: its handle, its head, the row gap
 *  and its foot, in frame px. */
export const GRID_SURROUND = SEAM_HANDLE.h + UPRIGHT_HEAD_H + UPRIGHT_SPACE.row + UPRIGHT_FOOT;

/**
 * The upright object grid's height, the most a handle may draw it to and the heights it rests at, in
 * frame px. A height the handle set (`asked`) is kept between one row (`least`) and what the panel's
 * `reach` leaves it, over the column up to the top row; with none set, the grid stands at its `resting`
 * rows, kept within what `room` leaves it, so a resting panel stands clear of undo and redo
 * (`FrameLayout.bar`). A grid that would rest short of `turn`, where its cards stand in a grid, rests at
 * one row instead, since they then stand in one sideways row. `stops` are where a let-go handle rests:
 * one row, the resting rows and the most, each once and least first, leaving out any the rule above
 * would rest at one row.
 */
export function uprightGridHeight({ asked, least, turn, resting, room, reach }: {
  asked: number | null; least: number; turn: number; resting: number; room?: number; reach?: number;
}): { height: number; most: number; stops: number[] } {
  const gridFor = (panel: number | undefined) => Math.max(least, (panel ?? Infinity) - GRID_SURROUND);
  const most = gridFor(reach ?? room);
  const kept = (h: number) => Math.min(most, Math.max(least, h));
  const rest = (h: number) => (h < turn ? least : h);
  const atRest = Math.min(gridFor(room), kept(resting));
  const height = rest(asked !== null ? kept(asked) : atRest);
  const stops = [least, rest(atRest), rest(most)].filter((stop, i, all) => i === 0 || stop - all[i - 1]! > 1);
  return { most, stops, height };
}

/** The least the upright object panel works in: its handle, its head and one row of cards with the
 *  panel's padding (`bar-panel.tsx:useBarSurface`'s `least`). */
function uprightObjectLeast(px: (n: number) => number): number {
  return GRID_SURROUND + uprightGridLeast(px);
}

/** The grid's least height, in frame px: one row of cards. */
function uprightGridLeast(px: (n: number) => number): number {
  return uprightCellH(px) + UPRIGHT_GRID.gap;
}

/** The least height the cards stand in a grid at, in frame px: one row with its names, the gap and the
 *  next row's cards whole, their names left to scroll into view. */
function uprightGridTurn(px: (n: number) => number): number {
  return uprightCellH(px) + UPRIGHT_GRID.gap + px(ROW.card);
}

/** How far past the grid's turning height a held handle draws it before the cards turn, either way, in
 *  frame px: half the grid's gap, so a finger resting at the turn never flaps between the two. */
const TURN_SLACK = UPRIGHT_GRID.gap / 2;

/** A drag as the handle reads it: the panel's rubber band, not a clamp, holds it near its ends. */
const keepDrag = (dy: number) => dy;

/** Where a cell in view stands in its grid and its size, in the grid's own px from the grid's drawn top
 *  left corner. */
interface CellAt { el: HTMLElement; x: number; y: number; w: number; h: number }

/** The first card a re-arrangement found in view, and where each cell in view stood, travel included. */
interface Before { lead: string | null; first: Map<string, CellAt> | null }

/** The cards of `grid`, in reading order. */
const cellsOf = (grid: HTMLElement) => Array.from(grid.querySelectorAll<HTMLElement>(`:scope > [${MORPH_PIECE_ATTR}]`));

/** The axis the grid scrolls along in the arrangement it stands in now. */
const axisOf = (grid: HTMLElement): 'x' | 'y' => (grid.dataset.arrangement === 'row' ? 'x' : 'y');

/** The first cell of `grid`, in reading order, that shows past the fade at the start of its view:
 *  the top left one in view. Read in the grid's own px, so the zoom never enters it. */
function leadIn(grid: HTMLElement): string | null {
  const x = axisOf(grid) === 'x';
  const at = x ? grid.scrollLeft : grid.scrollTop;
  const view = x ? grid.clientWidth : grid.clientHeight;
  const fade = withinStop(at) ? 0 : SCROLL_FADE;
  const cell = cellsOf(grid).find((el) => {
    const start = (x ? el.offsetLeft : el.offsetTop) - at;
    return start + (x ? el.offsetWidth : el.offsetHeight) > fade && start < view;
  });
  return cell?.getAttribute(MORPH_PIECE_ATTR) ?? null;
}

/** The cells of `grid` in its view, by id, where they are drawn: their measured boxes, the name line
 *  included and any travel still under way, in the grid's own px. Only the cells in view are measured,
 *  so a tab of hundreds of cards costs a few reads. */
function cellsInView(grid: HTMLElement): Map<string, CellAt> {
  const x = axisOf(grid) === 'x';
  const at = x ? grid.scrollLeft : grid.scrollTop;
  const view = x ? grid.clientWidth : grid.clientHeight;
  const g = grid.getBoundingClientRect();
  // The grid's drawn width over its own gives the zoom it is drawn at.
  const z = grid.offsetWidth > 0 ? g.width / grid.offsetWidth : 1;
  const out = new Map<string, CellAt>();
  for (const el of cellsOf(grid)) {
    const start = (x ? el.offsetLeft : el.offsetTop) - at;
    if (start + (x ? el.offsetWidth : el.offsetHeight) <= 0 || start >= view) continue;
    const b = el.getBoundingClientRect();
    out.set(el.getAttribute(MORPH_PIECE_ATTR)!, { el, x: (b.left - g.left) / z, y: (b.top - g.top) / z, w: b.width / z, h: b.height / z });
  }
  return out;
}

/** What the panel showed as it folds to the armed card or opens from it, taken before the change's DOM
 *  goes: each card in view with its drawn box and a copy of it, and the folded row with its card. */
interface FoldBefore {
  cards: { id: string; box: DOMRect; copy: HTMLElement }[];
  folded: { id: string | null; card: DOMRect | null; row: DOMRect; copy: HTMLElement } | null;
}

/** A card's catalog id, which the grid's cells and the folded card both carry. */
const catalogIdOf = (el: Element | null) => el?.querySelector('[data-catalog-id]')?.getAttribute('data-catalog-id') ?? null;

/** A copy of `el` to fade out where it stood: inert, and unmarked but for its catalog id. */
function leavingCopy(el: HTMLElement): HTMLElement {
  const copy = snapshot(el);
  for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
    for (const { name } of [...node.attributes]) if (name.startsWith('data-') && name !== 'data-catalog-id') node.removeAttribute(name);
  }
  copy.setAttribute(MORPH_STAND_IN_ATTR, '');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  return copy;
}

/** Where the view starts so `offset` stands just past the fade at the start of the view. */
const leadAt = (offset: number) => Math.max(0, offset - SCROLL_FADE);

/** The grid's height the panel's handle last set, in frame px, kept for the page's session; null
 *  until the handle is first dragged. */
const askedGrid = createSignal<number | null>(null);
const readAskedGrid = () => askedGrid.get();
const watchAskedGrid = (tell: () => void) => askedGrid.subscribe(() => tell());

/** Forgets the height the handle set, as a fresh page would. */
export function __resetUprightGrid(): void {
  askedGrid.emit(null);
}

/** What a press on an item cell's card and a reach for it do, as the panel's latest render says. */
interface CellActions { toggle: (id: string, multi: boolean) => void; reach: (id: string, at: unknown) => void }

/** One item's cell of the grid, rendered again only when its own facts change: a commit of the panel
 *  (a hold beginning or ending, a turn between the row and the grid) re-renders none of the hundreds of
 *  cards the All tab holds. Its card takes the touch action the grid names (`CARD_PAN_VAR`). */
const ItemCell = memo(function ItemCell({ item, name, shown, placed, selected, carries, piece, index, mark, actions, onCarry }: {
  item: CatalogItem; name: string; shown: boolean; placed: number; selected: boolean; carries: boolean;
  /** Whether the cell is a piece of the grid's morph. */
  piece: boolean;
  /** The cell's place in the whole grid, and what that place has it wear (`WindowRange.mark`). */
  index: number;
  mark: WindowRange['mark'];
  actions: { readonly current: CellActions };
  onCarry: (carried: boolean) => void;
}) {
  return (
    <ShelfGridCell name={name} shown={shown} piece={{ ...(piece ? { [MORPH_PIECE_ATTR]: item.id } : {}), ...mark(index) }}>
      <ItemCard item={item} placed={placed} selected={selected} onToggle={(multi) => actions.current.toggle(item.id, multi)}
        onReach={(at) => actions.current.reach(item.id, at)} carries={carries} pan="scroller" onCarry={onCarry} lazyArt />
    </ShelfGridCell>
  );
});

export function UprightObjectPanel({ model }: { model: ObjectShelfModel }) {
  const { items, counts, query, patch, isSelected, revealing, revealed: onRevealed } = model;
  const gridRef = useRef<HTMLDivElement>(null);
  const swapKey = model.searching ? 'search' : model.tab;
  const swap = useSwapReel(swapKey);
  /** The armed item, which the folded panel shows; a chooser's shelf never folds and carries nothing. */
  const armedItem = !model.pick && model.selectedItemId ? getCatalogItem(model.selectedItemId) ?? null : null;
  const folds = !model.pick;
  const carries = !model.pick;
  const layout = useFrameLayout()!;
  const { px: shelfPx, scale } = usePx();
  // The grid's cards and the depths reckoned from them stand at the share that fits the columns.
  const { columns, fit: cardFit } = uprightCardFit(layout.width - layout.edgeLeft - layout.edgeRight, ROW.card * scale);
  const px = (n: number) => shelfPx(n * cardFit);
  const t = useT();
  const locale = useLocale();
  const [folded, setFolded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const reduced = useReducedMotionConfig();
  const under = underOpenSearch(searchOpen, reduced);
  const gridBoxRef = useRef<HTMLDivElement>(null);
  /** A card of this panel is in the hand. */
  const [carrying, setCarrying] = useState(false);
  /** The catalog id of the card the pointer or keyboard is on. */
  const [reachedId, setReachedId] = useState<string | null>(null);
  const isFolded = folded && folds && (!!armedItem || !!patch?.selected);
  const asked = useSyncExternalStore(watchAskedGrid, readAskedGrid, readAskedGrid);
  const zoom = useFrameZoom();
  const cellH = uprightCellH(px);
  const gridLeast = uprightGridLeast(px);
  const turnAt = uprightGridTurn(px);
  const { most: gridMost, height: settledGrid, stops } = uprightGridHeight({
    asked, least: gridLeast, turn: turnAt, resting: UPRIGHT_GRID.rows * (cellH + UPRIGHT_GRID.gap), room: layout.bar.room, reach: layout.bar.reach,
  });
  /** A held handle drives the grid's height, which it writes past React on each move; React hears the
   *  drag only where the cards turn, and the commit re-arranges them at the live height those writes
   *  left, since the heights it renders have not changed. A throw rests at the stop nearest where it
   *  lands, on the side of the turn the cards stand on where it lands within the turn's slack. */
  const drawer = useHandleFollow({
    settled: settledGrid, least: gridLeast, most: gridMost, stretch: layout.height, stops, zoom,
    boxes: () => [gridBoxRef.current, gridRef.current],
    pick: (landing) => {
      const row = Math.abs(landing - turnAt) <= TURN_SLACK ? shownRow.current : landing < turnAt;
      const side = stops.filter((stop) => (stop < turnAt) === row);
      return nearestStop(side.length ? side : stops, landing);
    },
    // Set down slowly, the grid keeps the height the finger left on the side of the turn the cards
    // stand on, so the row rests at one row and the grid no lower than the turn.
    free: (height) => (shownRow.current ? gridLeast : Math.max(turnAt, height)),
    // A settle turns the cards to the arrangement of the height it rests at as it sets off, from the
    // release, never from its spring's frames: a commit in a frame callback paints one frame of the new
    // arrangement before its turn plays.
    onSettle: (height) => { askedGrid.emit(height); turnTo(height < turnAt); },
    // The cards keep the arrangement they stand in until the hold's own height turns them.
    onBegin: () => setHeldRow(shownRow.current),
    onMove: (live, settling) => {
      if (!settling) turnTo(shownRow.current ? live < turnAt + TURN_SLACK : live < turnAt - TURN_SLACK);
    },
    onEnd: () => setHeldRow(null),
  });
  const { following } = drawer;
  function turnTo(row: boolean) {
    if (carrying || row === shownRow.current) return;
    shownRow.current = row;
    setHeldRow(row);
  }
  // Open, the panel needs its head and a row of cards; folded to the armed card, all of it, measured.
  // The grid caps its own height, so the root does not scroll.
  // Open, the handle stands in the panel's top padding.
  const { root, reveal } = useBarSurface('dark', {
    least: isFolded ? undefined : uprightObjectLeast(px),
    ...(isFolded ? {} : { top: 0 }), scroll: false,
    following,
  });

  const fold = () => { setReachedId(null); setFolded(true); };
  const unfold = () => setFolded(false);
  const toggleItem = (id: string, multi = false) => {
    const arming = !isSelected(id);
    model.toggleItem(id, multi);
    // Picking a card beside the armed ones keeps the grid open for the next.
    if (arming && !multi) fold();
  };
  const togglePatch = () => {
    const arming = !patch!.selected;
    patch!.onToggle();
    if (arming) fold();
  };

  // A fresh grid holds no reached card.
  useEffect(() => setReachedId(null), [swapKey]);

  const gridMax = settledGrid;
  // Room for less than the grid's turn: the cards stand in one row that scrolls sideways, each in the column
  // width the grid would give it, with the grid's gap, so a switch keeps every card's size. A carry
  // keeps the arrangement it began in, so the carried card's slot never moves under it; a held handle
  // turns the cards as its live height passes the turn by `TURN_SLACK` (`heldRow`, null at rest).
  const roomForOneRow = gridMax < turnAt;
  const [heldRow, setHeldRow] = useState<boolean | null>(null);
  const carriedRow = useRef(roomForOneRow);
  if (!carrying) carriedRow.current = heldRow ?? roomForOneRow;
  const oneRow = carriedRow.current;
  /** The arrangement standing now, read by the handle's moves between renders. */
  const shownRow = useRef(oneRow);
  shownRow.current = oneRow;
  const gridW = layout.width - layout.edgeLeft - layout.edgeRight;
  const columnW = (gridW - (columns - 1) * UPRIGHT_GRID.gap) / columns;
  // Only the cards within a screen of the view stand in the grid; spacers stand for the rest.
  const leads = patch ? 1 : 0;
  const cards = useWindowRange(gridRef, {
    count: items.length + leads, axis: oneRow ? 'x' : 'y', reset: swapKey,
    guess: oneRow ? { stride: columnW + UPRIGHT_GRID.gap, lead: 0, per: 1, view: gridW }
      : { stride: cellH + UPRIGHT_GRID.gap, lead: 0, per: columns, view: gridMax },
  });
  const kept = items.slice(Math.max(0, cards.start - leads), Math.max(0, cards.end - leads));
  /** What stands for the `lines` of cards left out on one side, `room` css px of them with the gap
   *  after them: columns spanned in the row, a row of its own in the grid. */
  const spacer = (key: string, lines: number, room: number) => (lines <= 0 ? null : (
    <div key={key} aria-hidden style={oneRow ? { gridColumn: `span ${lines}` } : { gridColumn: '1 / -1', height: room - UPRIGHT_GRID.gap }} />
  ));

  // A revealed card opens the panel, then the grid brings it to the middle.
  useEffect(() => {
    if (!revealing) return;
    if (folded) { setFolded(false); return; }
    const grid = gridRef.current;
    const index = items.findIndex((item) => item.id === revealing);
    if (!grid || index < 0) return;
    if (!oneRow) centreSpanIn(grid, cards.at(index + leads), cellH, 'y');
    onRevealed();
  }, [revealing, folded, items, onRevealed, oneRow, cards, leads, cellH]);
  const gridFade = useScrollFade(gridRef, oneRow ? 'x' : 'y');
  // Laid out in columns the grid scrolls down by itself, and the hook stands aside.
  useWheelToHorizontal(gridRef, { zoom, smooth: true });
  // The cards travel between the arrangements; the card first in view before a turn leads the view after it.
  const preview = useUiPreview();
  const still = reduced === true || preview;
  /** The travels of the last turn, which a turn after it replaces. */
  const travels = useRef<Animation[]>([]);
  /** The copies of the cards the last turn took from where they stood, which a turn after it removes. */
  const leaving = useRef<HTMLElement[]>([]);
  useEffect(() => () => {
    for (const a of travels.current) a.cancel();
    for (const copy of leaving.current) copy.remove();
  }, []);
  const arrangement = oneRow ? 'row' : 'grid';
  /** A fresh grid (another tab or the search) has painted; a turn before that has nothing seen to
   *  travel from. A turn soon after another needs no wait: its pass draws each card where it stood, held
   *  or flying, which is where the measure finds it. */
  const painted = useRef(false);
  useLayoutEffect(() => {
    painted.current = false;
    if (typeof requestAnimationFrame !== 'function') { painted.current = true; return; }
    // The first frame's callbacks run before it paints; the second's after it has.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { painted.current = true; }); });
    return () => cancelAnimationFrame(frame);
  }, [swapKey]);
  const measureTurn = (grid: HTMLElement): Before => ({ lead: leadIn(grid), first: still || !painted.current ? null : cellsInView(grid) });
  const takeTurn = (): Before | null => {
    const grid = gridRef.current;
    return grid ? measureTurn(grid) : null;
  };
  const leadTurn = ({ lead }: Before) => {
    const grid = gridRef.current;
    if (!grid) return;
    const index = lead === PATCH ? 0 : lead === null ? -1 : items.findIndex((item) => item.id === lead);
    const offset = index < 0 ? 0 : leadAt(cards.at(lead === PATCH ? 0 : index + leads));
    if (oneRow) grid.scrollLeft = offset;
    else grid.scrollTop = offset;
    // The cards about the lead stand before the turn's travel measures them.
    cards.sync();
  };
  const endTurn = () => {
    for (const a of travels.current) a.cancel();
    travels.current = [];
    for (const copy of leaving.current) copy.remove();
    leaving.current = [];
  };
  const foldRef = useRef<HTMLDivElement>(null);
  /** The fold's layer of leaving copies and its travels while one plays. */
  const folding = useRef<{ layer: HTMLElement | null; runs: Animation[] }>({ layer: null, runs: [] });
  const endFold = () => {
    for (const a of folding.current.runs) a.cancel();
    folding.current.layer?.remove();
    folding.current = { layer: null, runs: [] };
  };
  useEffect(() => endFold, []);
  const takeFold = (): FoldBefore | null => {
    if (still) return null;
    const grid = gridRef.current, row = foldRef.current;
    const cards = grid ? [...cellsInView(grid).values()].flatMap((at) => {
      const id = catalogIdOf(at.el);
      return id ? [{ id, box: at.el.getBoundingClientRect(), copy: leavingCopy(at.el) }] : [];
    }) : [];
    const card = row?.querySelector('[data-catalog-id]') ?? null;
    const folded = row ? { id: catalogIdOf(row), card: card?.getBoundingClientRect() ?? null, row: row.getBoundingClientRect(), copy: leavingCopy(row) } : null;
    return { cards, folded };
  };
  /** The panel folding to the armed card or opening from it, on the band's own glide: the armed card
   *  travels between its cell and the folded row, and what only one shows fades, leaving early where it
   *  stood, held to the band's top edge so none of it stands over the map, and arriving late. */
  const playFold = ({ cards, folded }: FoldBefore) => {
    const panel = root.ref.current;
    if (!panel?.parentElement) return;
    endFold();
    const timing = { duration: seconds('shell.bar.expand') * 1000, easing: easingCss('shell.bar.expand') };
    const shares = fadeShares('shell.bar.expand');
    const out = [{ opacity: 1 }, { opacity: 0, offset: shares.out }, { opacity: 0 }];
    const late = [{ opacity: 0 }, { opacity: 0, offset: shares.in }, { opacity: 1 }];
    const zoomOf = (el: HTMLElement) => (el.offsetWidth > 0 ? el.getBoundingClientRect().width / el.offsetWidth : 1);
    const z = zoomOf(panel);
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    Object.assign(layer.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: getComputedStyle(panel).zIndex });
    // Under the panel, so the travelling card passes over what leaves.
    panel.parentElement.insertBefore(layer, panel);
    const runs: Animation[] = [];
    const leave = (copy: HTMLElement, box: DOMRect) => {
      Object.assign(copy.style, { position: 'absolute', margin: '0', boxSizing: 'border-box', left: `${box.left / z}px`, top: `${box.top / z}px`, width: `${box.width / z}px`, height: `${box.height / z}px` });
      layer.appendChild(copy);
      runs.push(copy.animate(out, { ...timing, fill: 'forwards' }));
    };
    /** `el` set off from `from`, a drawn box, to where it stands. */
    const travel = (el: HTMLElement, from: DOMRect) => {
      const to = el.getBoundingClientRect(), k = zoomOf(el);
      if (to.width < 1 || to.height < 1) return;
      el.style.transformOrigin = '0 0';
      runs.push(el.animate([
        { transform: `translate(${(from.left - to.left) / k}px, ${(from.top - to.top) / k}px) scale(${from.width / to.width}, ${from.height / to.height})` },
        { transform: 'none' },
      ], timing));
    };
    const row = foldRef.current, grid = gridRef.current;
    if (row) {
      // Folding: the armed card's cell travels into the folded card, and the rest of the row arrives late.
      const armed = cards.find((c) => c.id === catalogIdOf(row));
      const card = row.firstElementChild instanceof HTMLElement ? row.firstElementChild : null;
      for (const c of cards) if (c !== armed) leave(c.copy, c.box);
      if (armed && card) travel(card, armed.box);
      for (const kid of row.children) if (kid instanceof HTMLElement && kid !== card) runs.push(kid.animate(late, timing));
    } else if (grid && folded) {
      // Opening: the folded card travels into its cell, and every other cell arrives late.
      leave(folded.copy, folded.row);
      const copied = folded.card ? folded.copy.firstElementChild : null;
      if (copied instanceof HTMLElement) copied.style.visibility = 'hidden';
      for (const at of cellsInView(grid).values()) {
        if (folded.card && catalogIdOf(at.el) === folded.id) travel(at.el, folded.card);
        else runs.push(at.el.animate(late, timing));
      }
    }
    folding.current = { layer, runs };
    clipToBand(layer);
    const last = runs[runs.length - 1];
    if (last) last.onfinish = () => { if (folding.current.layer === layer) endFold(); };
    else endFold();
  };
  /** A cell in view in both arrangements that moves less than half its size along its column or its line
   *  travels from its measured box to its new one, so no card crosses another; every other cell in view
   *  before the turn leaves early where it stood, as a copy fading out, and every other cell in view
   *  after it arrives late where the new arrangement puts it, on the re-arrangement's fade shares. */
  const playTurn = ({ first }: Before) => {
    const grid = gridRef.current;
    if (!first || !grid) return;
    endTurn();
    const timing = { id: MORPH_ANIMATION, duration: seconds('shelf.layout.morph') * 1000, easing: easingCss('shelf.layout.morph') };
    const shares = fadeShares('shelf.layout.morph');
    const now = cellsInView(grid);
    const travelled = new Set<string>();
    for (const [id, at] of now) {
      const was = first.get(id);
      const dx = was ? was.x - at.x : 0, dy = was ? was.y - at.y : 0;
      if (was && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) { travelled.add(id); continue; }
      if (was && (Math.abs(dx) < at.w / 2 || Math.abs(dy) < at.h / 2)) {
        travelled.add(id);
        travels.current.push(at.el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], timing));
        continue;
      }
      travels.current.push(at.el.animate([{ opacity: 0 }, { opacity: 0, offset: shares.in }, { opacity: 1 }], timing));
    }
    for (const [id, was] of first) {
      if (travelled.has(id)) continue;
      const copy = leavingCopy(was.el);
      Object.assign(copy.style, {
        position: 'absolute', margin: '0', pointerEvents: 'none', boxSizing: 'border-box',
        left: `${was.x + grid.scrollLeft}px`, top: `${was.y + grid.scrollTop}px`, width: `${was.w}px`, height: `${was.h}px`,
      });
      grid.appendChild(copy);
      leaving.current.push(copy);
      const fade = copy.animate([{ opacity: 1 }, { opacity: 0, offset: shares.out }, { opacity: 0 }], { ...timing, fill: 'forwards' });
      fade.onfinish = () => copy.remove();
    }
  };
  const touch = useTouchMode();
  const nameShown = (id: string, selected: boolean) => touch || (reachedId ? reachedId === id : selected);
  const onReach = (id: string) => (at: unknown) => setReachedId((was) => (at ? id : was === id ? null : was));
  const actions: CellActions = { toggle: toggleItem, reach: (id, at) => onReach(id)(at) };
  const cellActions = useRef(actions);
  cellActions.current = actions;
  const cell = (key: string, name: string, shown: boolean, card: ReactNode) => (
    <ShelfGridCell key={key} name={name} shown={shown} piece={{ ...(preview ? {} : { [MORPH_PIECE_ATTR]: key }), ...cards.mark(0) }}>{card}</ShelfGridCell>
  );
  // The folded card shows its name beside it, so it reports no reach.
  const quiet = () => {};

  return (
    <motion.div
      {...helpTargetAttr('objects')}
      {...mapEdgeAttr('bottom')}
      {...reveal}
      {...root}
      style={{
        ...root.style,
        display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: UPRIGHT_SPACE.row,
      }}
    >
      <PanelTone tone="dark">
        {/* Upright, the panel covers the map for any pointer, so it collapses for a mouse carry too. */}
        {carrying ? <CarryCancel style={{ paddingTop: UPRIGHT_SPACE.pad }} /> : null}
        {/* Out of flow and out of sight while carrying, never unmounted: unmounting the carried card ends its carry. */}
        <div style={carrying
          ? { position: 'absolute', left: 0, right: 0, top: 0, display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: UPRIGHT_SPACE.row, visibility: 'hidden' }
          : { display: 'contents' }}
        >
          <MorphOnChange<FoldBefore> change={isFolded} measure={takeFold} play={playFold} stop={endFold}>
          {isFolded ? null : (
            <SeamHandle
              label={t('shelf.resize')}
              zoom={zoom}
              value={{ now: Math.round(gridMax), min: Math.round(gridLeast), max: Math.round(gridMost) }}
              clamp={keepDrag}
              onDrag={drawer.follow}
              onRelease={drawer.release}
              onGrab={drawer.grab}
              onTap={drawer.tap}
              onCancel={drawer.cancel}
              follows
              onStep={drawer.step}
              plate="dark"
              testId="shell-shelf-handle"
              helpTarget={{ page: 'touch', anchor: 'touch-upright' }}
              // The head's row stands over the strip's foot and keeps its presses, so a fingertip's reach grows
              // from the grip up over the map past the panel's edge, closed where the panel stands drawn so
              // near its most that the top row is in that reach.
              reach={null}
              gripReach={{ bottom: false, top: gridMost - gridMax >= TOUCH_TARGET }}
              // The panel's column gap stands under it; the handle's own strip is the air over the head.
              style={{ position: 'relative', flex: 'none', marginBottom: -UPRIGHT_SPACE.row, zIndex: 1 }}
            />
          )}
          {isFolded ? (
            // The panel folded to the armed card: a press anywhere on it opens the panel again.
            <div ref={foldRef} data-testid="shell-shelf-folded" onClick={unfold} style={{ display: 'flex', alignItems: 'center', gap: EDGE, cursor: cursors.clickable }}>
              <ScaleProvider value={SHELF_SCALE * FOLDED_CARD}>
                {armedItem ? (
                  <ItemCard item={armedItem} placed={counts?.get(armedItem.id) ?? 0} selected onToggle={unfold} onReach={quiet}
                    carries={carries} onCarry={setCarrying} />
                ) : (
                  <SmartCard selected onToggle={unfold} onReach={quiet} />
                )}
              </ScaleProvider>
              <BarText role="chip" onMap>{armedItem ? localizedName(armedItem.name, locale) : t('smart.patch')}</BarText>
              {/* The brush button stands with the folded card, so Paint shows and opens without unfolding. */}
              {model.brushes ? (
                <span onClick={(e) => e.stopPropagation()} style={{ marginLeft: 'auto', display: 'flex' }}>
                  <ShelfBrushButton size={TOUCH_TARGET} paints={model.paints} />
                </span>
              ) : null}
            </div>
          ) : (
            <>
              {model.sourced ? null : (
                <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', minHeight: UPRIGHT_HEAD_H }}>
                  {/* The names stay under the open field, out of reach, so closing it shows them where they were;
                      they fade as the field grows over the whole row and return as it shrinks. */}
                  <div {...under.attrs} style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', marginRight: 2 * (TOUCH_TARGET + UPRIGHT_GRID.gap), ...under.style }}>
                    <ShelfCategoryTabs model={model} />
                  </div>
                  {/* Beside the search button, giving way to the open field as the names do (EDIT-64). */}
                  {model.brushes ? <div
                    {...under.attrs}
                    style={{
                      position: 'absolute', right: TOUCH_TARGET + UPRIGHT_GRID.gap, top: '50%', marginTop: -(TOUCH_TARGET + TAB_MARK_DEPTH) / 2,
                      display: 'flex', ...under.style,
                    }}
                  >
                    <ShelfBrushButton size={TOUCH_TARGET} paints={model.paints} />
                  </div> : null}
                  {/* Level with the names rather than with the names and their marks. */}
                  <ShelfSearchPill size={TOUCH_TARGET} open={searchOpen} onOpenChange={setSearchOpen} query={query}
                    setQuery={model.setQuery} reduced={reduced} style={{ top: '50%', marginTop: -(TOUCH_TARGET + TAB_MARK_DEPTH) / 2 }} />
                </div>
              )}
              {/* One box as tall whatever the tab holds, so a switch neither moves the panel nor lets the
                  arriving grid travel past its edge. */}
              {items.length === 0 ? <NoMatch model={model} style={{ height: gridMax }} /> : (
                <div ref={gridBoxRef} style={{ display: 'flex', flexDirection: 'column', height: gridMax, ...swap.clip }}>
                  <MorphOnChange<Before> key={swapKey} change={arrangement} measure={takeTurn} committed={leadTurn} play={playTurn}>
                    <motion.div
                      ref={gridRef}
                      key={swapKey}
                      data-testid="shell-shelf-grid"
                      data-arrangement={arrangement}
                      className="pw-noscroll"
                      {...swap.reel}
                      style={{
                        position: 'relative', display: 'grid', gap: UPRIGHT_GRID.gap, height: gridMax, overscrollBehavior: 'contain',
                        ...(oneRow
                          ? { gridAutoFlow: 'column', gridAutoColumns: columnW, alignContent: 'start', overflowX: 'auto', overflowY: 'hidden' }
                          : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, alignContent: 'start', overflowY: 'auto', overflowX: 'hidden' }),
                        ...gridFade,
                        ...{ [CARD_PAN_VAR]: oneRow ? 'pan-x' : 'pan-y' } as CSSProperties,
                      }}
                    >
                      <ScaleProvider value={scale * cardFit}>
                        {spacer('before', cards.start / (oneRow ? 1 : columns), cards.before)}
                        {patch && cards.start === 0 ? cell(PATCH, t('smart.patch'), nameShown(PATCH, patch.selected),
                          <SmartCard selected={patch.selected} onToggle={togglePatch} onReach={onReach(PATCH)} />) : null}
                        {kept.map((item, i) => {
                          const selected = isSelected(item.id);
                          return <ItemCell key={item.id} item={item} name={localizedName(item.name, locale)} shown={nameShown(item.id, selected)}
                            placed={counts?.get(item.id) ?? 0} selected={selected} carries={carries} piece={!preview}
                            index={Math.max(cards.start, leads) + i} mark={cards.mark} actions={cellActions} onCarry={setCarrying} />;
                        })}
                        {spacer('after', Math.ceil((items.length + leads) / (oneRow ? 1 : columns)) - Math.ceil(cards.end / (oneRow ? 1 : columns)), cards.after)}
                      </ScaleProvider>
                    </motion.div>
                  </MorphOnChange>
                </div>
              )}
            </>
          )}
          </MorphOnChange>
        </div>
      </PanelTone>
    </motion.div>
  );
}
