/**
 * Where the selection card stands. All lengths are visual px (the projection's output); the card
 * divides its chrome zoom back out when it writes them.
 *
 * The card is a header row that grows a details body away from the selection. The header is placed
 * where the opened card also fits, so opening the details never moves the row the pointer is on:
 * above the selection, else below it, else beside it and level with it, growing toward whichever end
 * has more room.
 * Where no side holds the opened card (a short map area on an upright screen), the header stands
 * above or below, whichever has more room, and the details scroll in what is left; it stands over
 * the selection only where not even the header fits there. The card draws under the frame, so it
 * keeps to the map area the frame leaves clear. The header's arrow keeps to the edge rule of
 * `primitives/callout/callout-shape.ts`: above or below, the card moves along so the arrow's base stands on
 * the straight part of its edge; beside, the arrow stands on the header's round end and the card
 * moves to stand level with the selection.
 */
import { arrowInset, maxLean, placeOnEdge, type CalloutArrow } from '../../primitives/callout/callout-shape';
import type { CalloutAim } from '../../primitives/callout/CalloutOutline';

export interface ScreenBounds { x: number; y: number; w: number; h: number }
export interface ViewportSize { width: number; height: number }
export interface Area { left: number; top: number; right: number; bottom: number }
interface CardSize {
  /** Header row width and height. */
  w: number;
  h: number;
  /** Height the details body adds when open. */
  body: number;
}

export type CardSide = 'above' | 'below' | 'right' | 'left';

type CardPlacement =
  | { visible: false }
  | {
    visible: true;
    /** Header row's top-left corner. */
    left: number;
    top: number;
    side: CardSide;
    /** The body grows upward from the header (the header is the card's bottom row). */
    growUp: boolean;
    /** The point on the header's selection-facing edge the arrow aims at. */
    tail: { x: number; y: number };
  };

/** A placement that shows the card. */
export type ShownPlacement = Extract<CardPlacement, { visible: true }>;

/** Clear air between the selection and the header, in visual px. */
const CARD_GAP = 14;
/** Distance kept from the edge of the clear map area, in visual px. */
const CARD_MARGIN = 8;

/** The header's arrow, in visual px: the furthest its tip leans (`primitives/callout/callout-shape.ts:maxLean`), and the
 *  least distance its aim keeps from either end of the header's top or bottom edge (`arrowInset`). */
interface CardArrow { lean: number; inset: number }

/** The arrow of a header `row` css px tall, as the placement of a card drawn at `zoom` reads it. */
export function cardArrow(row: number, arrow: CalloutArrow, zoom: number): CardArrow {
  return { lean: maxLean(arrow) * zoom, inset: arrowInset(row / 2, arrow) * zoom };
}

/** The widest header the clear area holds, in visual px. */
function headerRoom(area: Area, margin = CARD_MARGIN): number {
  return area.right - area.left - 2 * margin;
}

function placeSelectionCard(
  bounds: ScreenBounds,
  size: CardSize,
  viewport: ViewportSize,
  opts: {
    area?: Area;
    gap?: number;
    margin?: number;
    /** A side to keep while it still fits, so a moving camera does not flip the card. */
    prefer?: CardSide;
    arrow?: CardArrow;
  } = {},
): CardPlacement {
  const { area = { left: 0, top: 0, right: viewport.width, bottom: viewport.height }, gap = CARD_GAP, margin = CARD_MARGIN, prefer } = opts;
  const arrow = opts.arrow ?? { lean: 0, inset: 0 };
  const { x, y, w, h } = bounds;
  if (![x, y, w, h].every(Number.isFinite) || w < 0 || h < 0
    || x + w < 0 || y + h < 0 || x > viewport.width || y > viewport.height) return { visible: false };
  // A partly visible selection keeps its card reachable: measure against the on-screen part.
  const l = Math.max(0, x), t = Math.max(0, y);
  const r = Math.min(viewport.width, x + w), b = Math.min(viewport.height, y + h);
  const cx = (l + r) / 2, cy = (t + b) / 2;
  const full = size.h + size.body;
  const minX = area.left + margin, maxX = area.right - margin, minY = area.top + margin, maxY = area.bottom - margin;
  // Above or below, the card starts centred on the selection and moves along as the arrow's base needs.
  const alongX = () => placeOnEdge({ target: cx, start: cx - size.w / 2, size: size.w, inset: arrow.inset, min: minX, max: maxX });
  const clampY = (v: number, span: number) => Math.max(minY, Math.min(maxY - span, v));

  // `span` is the height that must fit: the opened card, or only the header where the details scroll.
  const above = (span = full): CardPlacement | null => {
    if (t - gap - span < minY) return null;
    // A selection partly under the frame still gets its header in the clear area.
    const top = Math.min(t - gap - size.h, maxY - size.h);
    return { visible: true, left: alongX(), top, side: 'above', growUp: true, tail: { x: cx, y: top + size.h } };
  };
  const below = (span = full): CardPlacement | null => {
    if (b + gap + span > maxY) return null;
    const top = Math.max(b + gap, minY);
    return { visible: true, left: alongX(), top, side: 'below', growUp: false, tail: { x: cx, y: top } };
  };
  // Beside, the header sits level with the selection, shifted only as far as the opened card needs.
  const besideUp = cy - minY > maxY - cy;
  const want = cy - size.h / 2;
  const besideTop = besideUp ? Math.min(maxY - size.h, Math.max(minY + size.body, want)) : clampY(want, full);
  // The arrow stands on the header's round end and its tip leans toward the selection as far as it may.
  const besideEnd = besideTop + size.h / 2;
  const besideTip = besideEnd + Math.max(-arrow.lean, Math.min(arrow.lean, cy - besideEnd));
  const beside = (right: boolean): CardPlacement => {
    const left = Math.max(minX, right ? Math.min(r + gap, maxX - size.w) : l - gap - size.w);
    return {
      visible: true, left, top: besideTop, side: right ? 'right' : 'left', growUp: besideUp,
      tail: { x: right ? left : left + size.w, y: cy },
    };
  };
  // A side holds the opened card only where it fits the area with the header's pointer still on the
  // selection; details taller than that (a placed blueprint's) would pin the header to an edge.
  const level = full <= maxY - minY && besideTip >= t && besideTip <= b;
  const rightFits = level && r + gap + size.w <= maxX, leftFits = level && l - gap - size.w >= minX;

  if (prefer === 'above' || prefer === 'below') {
    const kept = prefer === 'above' ? above() : below();
    if (kept) return kept;
  } else if ((prefer === 'right' && rightFits) || (prefer === 'left' && leftFits)) return beside(prefer === 'right');
  const opened = above() ?? below();
  if (opened) return opened;
  if (rightFits || leftFits) return beside(rightFits);
  const headers = t - minY >= maxY - b ? [above(size.h), below(size.h)] : [below(size.h), above(size.h)];
  return headers[0] ?? headers[1] ?? beside(true);
}

/** The header row's parts, in visual px: the name at its natural width (up to its longest), and the rest. */
interface HeaderParts { title: number; others: number }

/**
 * Places the card with its name fitted to the room: placed at the name's natural width, the area
 * widens to the columns level with the header row (`areaAt(rows)`), the name takes what that width
 * leaves between `titleMin` and `titleMax` (nothing where `titleMin` does not fit), and the card is
 * placed again at that width, keeping its side. The result depends only on the natural widths, never
 * on a fit made before, so re-reading a card whose header has just been resized lands where it stands.
 */
export function placeFittedCard(
  bounds: ScreenBounds, header: HeaderParts, size: { h: number; body: number }, viewport: ViewportSize,
  opts: {
    areaAt: (rows?: { top: number; bottom: number }) => Area; prefer?: CardSide; titleMin: number; titleMax: number; arrow?: CardArrow;
  },
): { placement: CardPlacement; area: Area; titleCap: number; size: CardSize } {
  const { areaAt, arrow } = opts;
  const natural = Math.min(header.title, opts.titleMax);
  const first = placeSelectionCard(bounds, { ...size, w: header.others + natural }, viewport,
    { area: areaAt(), prefer: opts.prefer, ...(arrow ? { arrow } : {}) });
  let area = areaAt();
  if (first.visible) {
    const right = areaAt({ top: first.top, bottom: first.top + size.h }).right;
    if (right > area.right) area = { ...area, right };
  }
  // Where the room holds the controls but not the shortest name, the name is left out: the card stays
  // on screen, the thumbnail's count stands for a group, and the details button keeps the name as its label.
  const room = headerRoom(area) - header.others;
  const titleCap = room < opts.titleMin ? 0 : Math.min(opts.titleMax, room);
  const fitted = { ...size, w: header.others + Math.min(natural, titleCap) };
  const placement = placeSelectionCard(bounds, fitted, viewport, { area, prefer: first.visible ? first.side : opts.prefer, ...(arrow ? { arrow } : {}) });
  return { placement, area, titleCap, size: fitted };
}

/** The readings that decide whether the card re-reads its place: who is selected, where they stand,
 *  how they face, where the camera is, and the frame the card is drawn in. */
interface PlaceSignature {
  members: string;
  positions: string;
  rotations: string;
  camera: string;
  frame: string;
}

/** The place the card holds, with the readings it was taken under. */
export interface HeldPlace extends PlaceSignature {
  bounds: ScreenBounds;
  side?: CardSide;
}

/**
 * How a new reading treats the held place. The card keeps its bounds through the selection's own
 * edits: the same members, camera and frame, with positions unchanged or moved by a turn of their
 * own (or a group rotation that has just landed, `adopt`). Over the same members it prefers its
 * side, and it travels to a new place only while the camera stands still.
 */
export function holdPlace(held: HeldPlace | null, next: PlaceSignature, adopt: boolean): { keep: boolean; prefer?: CardSide; travel: boolean } {
  if (!held || held.members !== next.members) return { keep: false, travel: false };
  const still = held.camera === next.camera;
  const keep = still && held.frame === next.frame
    && (held.positions === next.positions || held.rotations !== next.rotations || adopt);
  return { keep, ...(held.side ? { prefer: held.side } : {}), travel: still };
}

/** Where the card's box stands, in css px for a card drawn at `zoom`: its left edge, the edge the
 *  header is pinned to (the bottom when the body grows up), and the room its details may fill. */
export function cardBoxStyle(
  p: ShownPlacement, size: CardSize, viewport: ViewportSize, area: Area, fit: { zoom: number; minRoom: number },
): { left: number; top: number | null; bottom: number | null; detailsMax: number } {
  const { zoom, minRoom } = fit;
  const room = p.growUp ? p.top - area.top - CARD_MARGIN : area.bottom - CARD_MARGIN - p.top - size.h;
  return {
    left: p.left / zoom,
    top: p.growUp ? null : p.top / zoom,
    bottom: p.growUp ? (viewport.height - p.top - size.h) / zoom : null,
    detailsMax: Math.max(minRoom, room / zoom),
  };
}

/**
 * Where the card's arrow aims, in the card's css px for a card drawn at `zoom`, and the card's
 * transform origin there; `row` is the header's height, which on a side edge is measured from the
 * card's far end when the details grow up.
 */
export function arrowAim(p: ShownPlacement, zoom: number, row: number): { aim: CalloutAim; origin: string } {
  const lx = (p.tail.x - p.left) / zoom, ly = (p.tail.y - p.top) / zoom;
  const aim: CalloutAim = p.side === 'above' || p.side === 'below'
    ? { side: p.side === 'above' ? 'down' : 'up', at: lx }
    : { side: p.side === 'right' ? 'left' : 'right', ...(p.growUp ? { at: row - ly, fromEnd: true } : { at: ly }) };
  const oy = Math.max(0, Math.min(row, ly));
  const origin = p.side === 'right' ? `0 ${oy}px` : p.side === 'left' ? `100% ${oy}px` : `${lx}px ${p.growUp ? '100%' : '0'}`;
  return { aim, origin };
}
