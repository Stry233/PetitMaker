/**
 * The card and shelf geometry the generate, Blueprint and object shelves share: the candidate card's
 * drawn proportions, its selection ring and plate, the batch tile, the settings strip, gaps and
 * padding, and the card height a shelf body leaves.
 * Labels determine control widths; cards retain their drawn proportions through `SHELF_SCALE`.
 */
import { EDGE, EDGE_RIGHT, RAIL, SHELF_SCALE, SHELF_TABS } from '../../units';
import { MOTIONS } from '../../../design/motion/registry';

/** Candidate-card geometry in design pixels. */
export const CARD = {
  w: 660,
  h: 450,
  pic: { x: 45, y: 35, w: 568, h: 333, r: 50 },
  label: { y: 382, h: 57 },
  /** How far the selected marker stands out past the plate on every side. */
  ring: 10,
  /** Inner corner radius; the selection marker adds `ring` to stay concentric. */
  radius: 30,
} as const;

/** Selection-ring offsets and radii as box shares, preserving an even concentric band when cards scale. */
const PLATE_INSET = 2;
const RING_OUT = CARD.ring - PLATE_INSET;
export const CHOSEN = {
  /** How far the marker stands outside the card's box, per axis, as a share of that axis. */
  insetX: RING_OUT / CARD.w,
  insetY: RING_OUT / CARD.h,
  /** Its corner, per axis, as a share of the marker's own box: the plate's radius plus the band. */
  radiusX: (CARD.radius + CARD.ring) / (CARD.w + 2 * RING_OUT),
  radiusY: (CARD.radius + CARD.ring) / (CARD.h + 2 * RING_OUT),
} as const;

/** The card plate's own box, inside its art's edge, as shares of the card's box per axis, and its
 *  corner per axis as a share of that box: where a plate drawn without the art stands. */
export const PLATE_BOX = {
  insetX: PLATE_INSET / CARD.w,
  insetY: PLATE_INSET / CARD.h,
  radiusX: CARD.radius / (CARD.w - 2 * PLATE_INSET),
  radiusY: CARD.radius / (CARD.h - 2 * PLATE_INSET),
} as const;

/** Tall, narrow batch-control geometry at the end of the candidate row. */
export const BATCH = { wide: 0.62, glyph: 30, radius: CARD.radius } as const;

/** Settings-strip height, card gap, label padding, and right alignment edge. */
export const STRIP = {
  h: 26, gap: 10, padX: 15, right: EDGE_RIGHT,
  /** Fixed CSS width; longer item names ellipsize. */
  chip: 160,
} as const;

/** Gaps in CSS pixels. */
export const GAP = {
  /** Names to candidate block. */
  row: 12,
  /** Card to card, and the last card to the batch tile. */
  card: 13,
  /** Controls inside the settings strip. */
  strip: 16,
  /** A slider's name, its track and its reading. */
  sliderPart: 10,
} as const;

/** Between the batch and clear controls, side by side or stacked: the card gap, so stacked the two
 *  share the card row's height rather than standing apart. */
export const PAIR_GAP = GAP.card;

/** Content padding; the right side reserves the rail while the backing remains full width. */
export const PAD = {
  top: 14, bottom: 12, side: SHELF_TABS.left, right: EDGE_RIGHT + RAIL.button + EDGE,
} as const;

/** Candidate-card height ceiling in CSS pixels. */
const CARD_MAX_H = CARD.h * SHELF_SCALE;

/** Candidate height under a shelf body whose top stands `tabsTop` above its foot
 *  (`frame-plan.ts:FrameLayout.bar`), after the settings strip and shelf spacing. */
export function cardHeight(tabsTop: number): number {
  return Math.min(CARD_MAX_H, tabsTop - PAD.bottom - STRIP.h - STRIP.gap - GAP.row);
}

/** The body's height under that top: its card and settings strip. */
export function bodyHeight(tabsTop: number): number {
  return cardHeight(tabsTop) + STRIP.gap + STRIP.h;
}

/** How much a carried card grows as it rises off the row: the registry's own amplitude. */
export const LIFT_SCALE = 1 + MOTIONS['item.carry.lift'].amplitude;
