/** The layer panel's plate and tile geometry, in css px, and the depths the rail plans it by. */
import { type LayerMode } from '../../frame';
import { PANEL_EDGE_WIDTH } from '../../../design/tokens';
import { roleSize } from '../../../design/text-weight';
import { TOUCH_FRAME_REACH } from '../../dock/panel-frame';
import { ELEVATION_MAX } from '../../../../core/game/profile';

/**
 * The plate's own sizes in css px, one set for both sizes (what differs is the tile), judged against a
 * generated map whose ground floor carries five figures.
 */
export const PANEL = {
  /** Inside the plate's own edge. */
  pad: 12,
  /** The plate's hairline, in css px. Counted in `plateDepth` because the plate is `border-box`:
   *  the edge comes out of the height the column hands it, not off the outside of it. */
  edge: PANEL_EDGE_WIDTH,
  /** The air between the head and the first floor. */
  headGap: 10,
  /** Above and below the mark on a head pill, and either side of it. Both head controls take them,
   *  so the two ends of the head are one drawn size and neither outweighs the other. */
  headPadY: 5,
  headPadX: 9,
  /** The mark inside a head control, which the `#` also holds as its minimum so both controls read as a pair. */
  headGlyph: 15,
  /** Between the two size arrows, which are a pair and so stand closer to each other than either
   *  does to the layer-numbers toggle beside them. */
  arrowGap: 5,
  headSplitGap: 8,
  /** Between the layer numbers' mark and the name touch mode shows beside it. */
  headNameGap: 6,
  /** The plate's own corner, in the frame's px like every other length here. */
  radius: 20,
} as const;
/** The head's controls in touch mode: a fingertip's drawn height, the arrows a little wider than tall. */
const TOUCH_HEAD = { headPadY: (40 - roleSize('head')) / 2, headPadX: 15, headGlyph: 18 } as const;
/** The head controls' padding and mark at the input mode's size. */
export const headOf = (touch = false): { headPadY: number; headPadX: number; headGlyph: number } =>
  (touch ? TOUCH_HEAD : PANEL);
/** The head's depth: one control's drawn height. */
export const headDepth = (touch = false): number => 2 * headOf(touch).headPadY + roleSize('head');
/** What one floor's tile is built out of. Every length in css px. */
interface TileMetrics {
  padX: number;
  /** The trailing side's padding where it differs from `padX`. */
  padEnd?: number;
  padY: number;
  /** Between two lines of one tile. */
  line: number;
  /** Between the band's chip and the floor's name, which is the chip's caption. */
  swatchGap: number;
  /** Between the count and whatever else shares its line: different kinds of thing, so they are
   *  separated by more than any one of them is internally. */
  readingGap: number;
  /** Between the eye and the lock, which are a pair and so sit closer than either does to the
   *  figure. */
  toggleGap: number;
  /** The band's colour, as a chip at the head of the tile. */
  swatch: number;
  /** Room for five figures, which is what a real map's ground floor carries, so the toggles hold
   *  their column across the whole stack and from one map to the next. */
  count: number;
  icon: number;
  /** The share bar's thickness, drawn the full width of the tile's content. */
  bar: number;
  radius: number;
  /** The air between tiles, following the tile's depth: it is the only thing separating floors. */
  gap: number;
  /** The round plate each toggle stands on, where the tile draws one (touch mode). */
  disc?: number;
}
/**
 * One floor's tile per size. The square has width to spare and depth to spend (name, count with the
 * toggles, bar on three lines); the file trades depth for width (words on one line). The bar keeps its
 * own line at both sizes, and a size's width is its longest line.
 */
const TILE: Record<'grid' | 'column', TileMetrics> = {
  grid: {
    padX: 12, padY: 10, line: 8, swatchGap: 7, readingGap: 12, toggleGap: 5,
    swatch: 13, count: 38, icon: 22, bar: 8, radius: 14, gap: 10,
  },
  column: {
    padX: 11, padY: 5, line: 4, swatchGap: 6, readingGap: 10, toggleGap: 4,
    swatch: 12, count: 38, icon: 20, bar: 6, radius: 12, gap: 6,
  },
};
/** The touch toggles' round plate and the drawing on it, one pair for the file, the square and the notes row. */
const TOUCH_DISC = 40;
const TOUCH_ICON = 20;
const TOUCH_COLUMN_GAP = 2;
/**
 * The file in touch mode: the name with its count over the bar, as one block beside the eye and the
 * lock on round plates. A row and its gap span a fingertip's reach, so each plate's hit area meets its
 * neighbours' above and below without covering them.
 */
const TOUCH_COLUMN: TileMetrics = {
  ...TILE.column, padEnd: 6, padY: (TOUCH_FRAME_REACH - TOUCH_DISC - TOUCH_COLUMN_GAP) / 2,
  line: 5, toggleGap: 10, icon: TOUCH_ICON, gap: TOUCH_COLUMN_GAP, disc: TOUCH_DISC,
};
/**
 * The square in touch mode keeps its three lines, the count beside the eye and the lock on the file's
 * round plates. The plates carry their own air, so the lines close up round them and a tile stands
 * about as deep as with the plain toggles; a tile and its gap still stand deeper than a fingertip's
 * reach, so each plate's hit area keeps clear of the next tile's. The trailing edge is the file's, so
 * the last plate lines up with the notes row's.
 */
const TOUCH_GRID: TileMetrics = {
  ...TILE.grid, padEnd: TOUCH_COLUMN.padEnd, padY: 7, line: 3, toggleGap: TOUCH_COLUMN.toggleGap,
  icon: TOUCH_ICON, disc: TOUCH_DISC,
};
const TOUCH_TILE = { grid: TOUCH_GRID, column: TOUCH_COLUMN } as const;
/** Width needed to keep all four header controls visible at either panel size. */
export const PLATE_MIN_WIDTH = 2 * (PANEL.pad + PANEL.edge + Math.max(TILE.grid.padX, TILE.column.padX))
  + 4 * (PANEL.headGlyph + 2 * PANEL.headPadX) + 2 * PANEL.arrowGap + PANEL.headSplitGap;
/** Which tile a size draws, at the pitch the input mode needs. The pill draws none, and takes the
 *  file's, since the file is what the count opens into. */
export const tileOf = (mode: LayerMode, touch = false): TileMetrics =>
  (touch ? TOUCH_TILE : TILE)[mode === 'grid' ? 'grid' : 'column'];
/** Every floor the map can hold, which is what both sizes list. */
const FLOORS = ELEVATION_MAX + 1;
/** The square's own column count, which lays the stack out as square as it goes. */
const GRID_COLS = Math.ceil(Math.sqrt(FLOORS));
/** The least width a floor's tile stands in: its count with the eye and the lock, which never give
 *  way; the name ends in an ellipsis rather than widening the tile past it. */
function tileLeastWidth(mode: LayerMode, touch = false): number {
  const tile = tileOf(mode, touch);
  return tile.padX + (tile.padEnd ?? tile.padX) + tile.count + tile.readingGap + 2 * (tile.disc ?? tile.icon) + tile.toggleGap;
}
/**
 * How many floors a row holds on a plate at most `width` css px wide (border-box), less a standing
 * scrollbar's `lane`: the file one, the square as many tiles as stand there whole at their least
 * width, up to its own count and never fewer than one, so no floor is ever cut off at the side.
 */
export function colsOf(mode: LayerMode, width = Infinity, touch = false, lane = 0): number {
  if (mode !== 'grid') return 1;
  const { gap } = tileOf(mode, touch);
  const room = width - 2 * (PANEL.pad + PANEL.edge) - lane;
  return Math.max(1, Math.min(GRID_COLS, Math.floor((room + gap) / (tileLeastWidth(mode, touch) + gap))));
}
/** Every row the whole stack takes at this size and column count, showing or not. */
const rowsOf = (mode: LayerMode, cols = colsOf(mode)) => Math.ceil(FLOORS / cols);
/** One tile's depth, following its layout; a line is as tall as the toggle standing on it. */
function tileDepth(mode: LayerMode, touch: boolean): number {
  const tile = tileOf(mode, touch);
  const toggle = tile.disc ?? tile.icon;
  if (mode !== 'grid' && tile.disc) return 2 * tile.padY + Math.max(tile.disc, roleSize('label') + tile.line + tile.bar);
  const words = mode === 'grid'
    ? roleSize('label') + tile.line + toggle
    : Math.max(toggle, roleSize('label'));
  return 2 * tile.padY + words + tile.line + tile.bar;
}
/** The notes row's "?", drawn at `help` css px over the file's chip slot and centred on it. */
const HELP = 16;
/** The pinned plan-notes row between the head and the floors, one line at either size, counted in every
 *  depth. `helpMarginX` is how far the "?" overhangs the chip slot either side (negative). */
export const NOTES_ROW = { padY: 5, gap: 6, help: HELP, helpMarginX: (TILE.column.swatch - HELP) / 2 } as const;
/** The notes row's own air above and below its line, a floor row's in touch mode. */
export const notesPadY = (touch = false): number => (touch ? TOUCH_COLUMN.padY : NOTES_ROW.padY);
/** The panel's leading column, from the plate's content edge: the head's numbers toggle, the notes row's
 *  "?" and every floor's chip start on it at both sizes. */
export const LEAD_X = TILE.column.padX + NOTES_ROW.helpMarginX;
/** How far a size's chip stands left of its tile's padding to start on the leading column; the name keeps its place. */
export const chipShift = (mode: LayerMode): number => LEAD_X - tileOf(mode).padX;
function notesRowDepth(touch: boolean): number {
  return 2 * notesPadY(touch) + Math.max(tileOf('column', touch).disc ?? TILE.column.icon, roleSize('label')) + NOTES_ROW.gap;
}
/** What a plate drawing `rows` rows of floors at this size comes to: the head, the notes row, the
 *  rows, and the plate's own air and edge. */
function depthOf(mode: LayerMode, rows: number, touch: boolean): number {
  return 2 * PANEL.edge + PANEL.pad + headDepth(touch) + PANEL.headGap
    + notesRowDepth(touch)
    + rows * tileDepth(mode, touch) + (rows - 1) * tileOf(mode, touch).gap + PANEL.pad;
}
/** What the whole stack takes at this size in `cols` columns, every floor showing. Deeper than the
 *  plate draws wherever `plateDepth` shows fewer rows than the stack has, which is what the file scrolls. */
export function fullDepth(mode: LayerMode, touch = false, cols = colsOf(mode)): number {
  return depthOf(mode, rowsOf(mode, cols), touch);
}
/** Maximum whole column rows that fit within the grid's natural depth, which the file never outgrows. */
function fileFloorsWithin(touch: boolean): number {
  const depth = fullDepth('grid', touch);
  let floors = 1;
  while (floors < FLOORS && depthOf('column', floors + 1, touch) <= depth) floors++;
  return floors;
}
/** How many rows of floors a size actually draws: the square shows the whole stack in its `cols`, the
 *  file every floor on an upright window, whose column has the depth, else as many as the square is deep. */
const shownRows = (mode: LayerMode, touch: boolean, cols: number, upright: boolean) =>
  (mode === 'grid' ? rowsOf(mode, cols) : upright ? FLOORS : fileFloorsWithin(touch));
/** Natural panel depth in CSS pixels with the square in `cols` columns; the rail may supply a smaller scrollable height. */
export function plateDepth(mode: LayerMode, touch = false, cols = colsOf(mode), upright = false): number {
  return depthOf(mode, shownRows(mode, touch, cols, upright), touch);
}
/** The header, notes and one complete row remain visible when the floor list scrolls. */
export function plateMinDepth(mode: LayerMode, touch = false): number {
  return depthOf(mode, 1, touch);
}
/** The stack as the panel shows it: every floor, with how full of the map it is. */
export interface Row {
  elevation: number;
  name: string;
  count: number;
  /** How much of the map's buildable ground this floor covers, 0..1. */
  share: number;
}
