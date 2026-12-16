/*
 * The window's plate: its wipe, its two shapes (floating and docked) and the heights the frame
 * reserves for it. The entry is a clip-path rather than a transform so the fixed character keeps its
 * containing block; four-component insets keep the interpolation stable between the seed, open and
 * docked shapes.
 */
import type { CSSProperties } from 'react';
import type { Variants } from 'framer-motion';
import { PLATE, PLATE_INK } from '../design/tokens';
import { radii } from '../design/styles';
import { framerMotion } from '../design/motion';
import { DOCK_CHROME_W, type DockEdge } from '../shell/dock/panel-frame';
import { SEAM_HANDLE } from '../primitives/controls/SeamHandle';
import { FIELD_HEIGHT } from './foot/metrics';
import { STATUS_CARD_HEIGHT } from './head/StatusCard';
import { PIN_KNOB } from './parts/IconButton';
import { edge, PANEL_GAP, PANEL_HEIGHT, PANEL_PAD, PANEL_WIDTH } from './panel-skin';

/** Floating plate radius in frame pixels, shared by its border, wipe and dock-knob placement. */
export const PANEL_RADIUS = radii.panel;

export const WIPE_SEED = `inset(0% 92% 92% 0% round ${PANEL_RADIUS}px)`;
export const WIPE_OPEN = `inset(0% -1% -1% 0% round ${PANEL_RADIUS}px)`;
export const WIPE_GROUND = 'inset(0% -1% -1% 0%)';

/** Carries the external dock knob along the plate's animated inset, accepting every CSS inset arity. */
export function knobCarry(clip: string): { x: number; y: number; scale: number } {
  const inset = /inset\(([^)]*)\)/.exec(clip)?.[1];
  if (inset === undefined) return { x: 0, y: 0, scale: 1 };
  const edges = (inset.split('round')[0] ?? '').trim().split(/\s+/).map((v) => parseFloat(v));
  const right = Math.max(0, (edges.length > 1 ? edges[1] : edges[0]) ?? 0) / 100;
  const bottom = Math.max(0, (edges.length > 2 ? edges[2] : edges[0]) ?? 0) / 100;
  return {
    x: 0 - PANEL_WIDTH * right,
    y: 0 - (PANEL_RADIUS + PIN_KNOB.size / 2) * bottom,
    scale: 1 - right,
  };
}

/** The holder owns opacity while the plate owns the matching clip-path wipe. */
export const panelVariants: Variants = {
  hidden: { opacity: 0 },
  shown: { opacity: 1 },
  ground: { opacity: 1 },
  gone: { opacity: 0, transition: framerMotion('panel.close') },
};

export const plateVariants: Variants = {
  hidden: { clipPath: WIPE_SEED },
  shown: { clipPath: WIPE_OPEN },
  ground: { clipPath: WIPE_GROUND },
  gone: { clipPath: WIPE_SEED, transition: framerMotion('panel.close') },
};

/** Docked plates are immediately square and opaque; the surrounding sheet supplies their entrance. */
export const REVEALED = { type: false } as const;

/** How many gaps stand between the window's three places. */
const PLACE_GAPS = 2;

/** Height reserved for the head, the field at rest, the gaps and the plate's padding. */
export const PINNED_HEIGHT = PANEL_PAD * 2 + STATUS_CARD_HEIGHT + FIELD_HEIGHT + PANEL_GAP * PLACE_GAPS;

/** Unpainted positioning box shared by the plate and its external dock tab. */
export const PLATE_HOLDER: CSSProperties = { position: 'relative', display: 'flex' };

/** Individual border and padding properties let React restore every edge after docking overrides. */
const PANEL_STYLE: CSSProperties = {
  width: PANEL_WIDTH,
  boxSizing: 'border-box',
  background: PLATE,
  borderTop: edge,
  borderRight: edge,
  borderBottom: edge,
  borderLeft: edge,
  borderRadius: PANEL_RADIUS,
  paddingTop: PANEL_PAD,
  paddingRight: PANEL_PAD,
  paddingBottom: PANEL_PAD,
  paddingLeft: PANEL_PAD,
  display: 'flex',
  flexDirection: 'column',
  gap: PANEL_GAP,
  color: PLATE_INK,
  overflow: 'hidden',
};

/** A docked plate fills the available height, squares its corners and draws no edge of its own: the
 *  sheet over it ends at the seam. A plate at the foot spans the window, leaves the seam's handle
 *  its strip over the head's band and scrolls as a whole, since the frame above may leave it
 *  shallower than the head alone. */
export function dockedStyle(cap: string | undefined, side: DockEdge): CSSProperties {
  const docked: CSSProperties = {
    ...PANEL_STYLE,
    height: cap ?? '100%',
    maxHeight: cap ?? '100%',
    borderRadius: radii.none,
    borderTop: '0',
    borderRight: '0',
    borderBottom: '0',
    borderLeft: '0',
  };
  if (side === 'bottom') {
    return {
      ...docked,
      width: '100%',
      paddingTop: PANEL_PAD + SEAM_HANDLE.h,
      overflow: undefined,
      overflowX: 'hidden',
      overflowY: 'auto',
    };
  }
  return { ...docked, width: PANEL_WIDTH + DOCK_CHROME_W };
}

/** The floating window: one height while a job, the welcome or a past job is in it, as far as the
 *  frame has room; with `hug`, the settings' and setup's own height up to that one, past which the
 *  body scrolls. */
export function panelStyle(cap: string | undefined, hug: boolean, grows = false): CSSProperties {
  const height = cap === undefined ? PANEL_HEIGHT : `min(${PANEL_HEIGHT}px, ${cap})`;
  // A window that grows keeps its one height as a floor and takes what its foot asks beyond it, as far as the frame has room.
  if (grows && !hug) return { ...PANEL_STYLE, minHeight: height, ...(cap === undefined ? {} : { maxHeight: cap }) };
  return { ...PANEL_STYLE, ...(hug ? { maxHeight: height } : { height }) };
}

/** How much sooner than the foot the body gives up a held block's height: the foot's share of what is given up rounds to nothing. */
const YIELDS_FIRST = 1000;

/**
 * The body. At the window's one height it takes what the head and the foot leave, so the foot gives
 * way only once the body stands at its floor; a window that hugs takes the body's own height.
 * `holds` px of a settled job's stage kept in view are what the body asks for, and what it gives up
 * down to its floor before the foot loses any of its own.
 */
export function bodyStyle(hug: boolean, holds?: number): CSSProperties {
  const flex = hug ? '1 1 auto' : holds === undefined ? '1 1 0' : `1 ${YIELDS_FIRST} ${holds}px`;
  return { flex, display: 'flex', flexDirection: 'column', minHeight: 0 };
}

/** Minimum useful body height in frame pixels. */
export const BODY_FLOOR = 72;

/** The body's floor while answers to choose among wait in the foot: nothing is in progress then, so
 *  the body keeps the order the question is about and gives the rest of its room to the answers. */
export const ASKING_BODY_FLOOR = 42;

/** The height the floating window asks of the frame to stand a body of `body` px over a foot cell of `cell` px. */
function roomHeight(body: number, cell: number): number {
  return PINNED_HEIGHT + body + PANEL_GAP + cell;
}

/** The height the floating window asks of the frame to show `cell` px of answers whole. */
export function askingHeight(cell: number): number {
  return roomHeight(ASKING_BODY_FLOOR, cell);
}

/** The height the floating window asks of the frame to hold `block` px of a settled job's stage in view, with `around` px of the plate around its body. */
export function holdingHeight({ block, around }: { block: number; around: number }): number {
  return block + around;
}

/**
 * Caps the body's floor at the height left after the head and the field, so a short plate shrinks
 * the body before its field. A plate that scrolls as a whole (`scrolls`: docked at the foot) keeps
 * the whole floor, since what the body holds is reached by scrolling to it; an uncapped standalone
 * mount uses the full default.
 */
export function bodyFloor(cap: string | undefined, scrolls = false, floor = BODY_FLOOR): string | number {
  if (cap === undefined || scrolls) return floor;
  return `min(${floor}px, max(0px, calc(${cap} - ${PINNED_HEIGHT}px)))`;
}
