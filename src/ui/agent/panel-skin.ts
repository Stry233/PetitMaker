/*
 * The assistant panel's semantic names over the shared design layer. Every value resolves to
 * `ui/design/styles.ts`, `ui/design/tokens.ts` or a frame measurement; no hex is written here or
 * elsewhere under `ui/agent/`, outside the character art.
 */
import { DANGER_SURFACE, INK, PANEL_EDGE, WAIT_TAUPE, STOPPED_TAUPE, SURFACE_SECONDARY, THINKING_PAPER, TILE_GREEN, TILE_PALE_YELLOW, rgbaOf } from '../design/tokens';
import { radii } from '../design/styles';
import { PANEL_COLUMN_W, PANEL_PLATE_PAD } from '../shell/dock/panel-frame';

/**
 * The paper the status card and a request cell paint their background: the session's state said as a
 * surface rather than as a word.
 */
export type PaperState = 'idle' | 'think' | 'work' | 'ask' | 'wait' | 'stop' | 'danger';

export const statePaper: Record<PaperState, string> = {
  /** Nothing asked, nothing owed. */
  idle: SURFACE_SECONDARY,
  /** The model is reasoning and no tool has run yet. */
  think: THINKING_PAPER,
  /** Tools are landing on the map. */
  work: TILE_GREEN,
  /** A gate is open and the user is owed an answer. */
  ask: TILE_PALE_YELLOW,
  /** Waiting on the provider, or on a retry. */
  wait: WAIT_TAUPE,
  /** The run was aborted, which is not a wait: taupe alone would say the work may yet continue. */
  stop: STOPPED_TAUPE,
  /** A terminal error is being reported. */
  danger: DANGER_SURFACE,
};

/** The panel's one border treatment, everywhere a card or the panel itself is outlined. Already the
 *  shell's own panel edge. */
export const edge = PANEL_EDGE;

/** The panel's width. Derived, not authored: the column stands under the mode row and lines up with
 *  it at both edges, so the row's own width (`ui/shell/dock/panel-frame.ts`) is the one number. */
export const PANEL_WIDTH = PANEL_COLUMN_W;

/** The height the window keeps while a job, the welcome or a past job is in it, yielding to the room
 *  the frame has; the settings and setup take their own. */
export const PANEL_HEIGHT = 540;

/** The panel's own padding, inside its plate. Derived like the width above it: the frame places the
 *  character's reserved seat against this inset, so the two read one number. */
export const PANEL_PAD = PANEL_PLATE_PAD;

/** The one gap between the window's places, and between the blocks of a view. */
export const PANEL_GAP = 14;

/** The radius of a corner standing `pad` inside a corner of radius `outer`, so the two curves share a
 *  centre; never tighter than a chip's. */
export const nest = (outer: number, pad: number): number => Math.max(radii.chip, outer - pad);

/** A cell standing on the window's plate: its corner nests in the window's, and its padding is the window's own. */
export const CELL_RADIUS = nest(radii.panel, PANEL_PAD);
export const CELL_PAD = 14;

/** A question the panel asks unrolls this wide, in frame px: the panel's own column less its gutters. */
export const PANEL_CONFIRM_W = 300;

/* Motion lives in `ui/design/motion/registry.ts`; `__tests__/ui/design/motion-registry.contract.test.ts` rejects numbers at call sites. */

/**
 * How far the panel lets a mark recede, by what it says. Unavailable controls use `UNAVAILABLE`
 * instead: these marks are present and readable, only quieter than the words beside them.
 */
export const recede = {
  /** A glyph or quotation beside its own words. */
  near: 0.9,
  /** A row that is not the live one: a stage not reached, a step a take-back would discard, a
   *  record from another map, an option that was not picked. */
  apart: 0.55,
  /** A mark that stands still: a held tape. */
  still: 0.45,
  /** A hairline rule inside model prose. */
  rule: 0.35,
} as const;

/** The ink tints the panel paints, each named for what wears it rather than for its alpha, derived
 *  from the ink so changing it reaches every tint. */
export const panelTint = {
  /** A chip plate on the status card's own paper: present, but not a second surface. */
  chip: rgbaOf(INK, 0.08),
} as const;

