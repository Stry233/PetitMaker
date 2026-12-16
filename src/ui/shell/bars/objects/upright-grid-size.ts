/** The sizes of an upright shelf panel's grid, in frame px: one cell's depth, what stands around the grid, the least it works in, where its cards turn from a row to a grid, and the height a handle may draw it to. */
import { TOUCH_TARGET } from '../../../design/scale';
import { SEAM_HANDLE } from '../../../primitives/controls/SeamHandle';
import { UPRIGHT_SPACE } from '../../units';
import { UPRIGHT_FOOT } from '../upright/bar-panel';
import { CELL_NAME_H } from './ShelfGridCell';
import { ROW, UPRIGHT_GRID } from '../shelf/object-shelf';

/** The tabs and search row over the grid, in frame px. */
export const UPRIGHT_HEAD_H = TOUCH_TARGET;

/** One grid cell's depth: the card and the name under it, in frame px at the shelf's scale. */
export function uprightCellH(px: (n: number) => number): number {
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
export function uprightObjectLeast(px: (n: number) => number): number {
  return GRID_SURROUND + uprightGridLeast(px);
}

/** The grid's least height, in frame px: one row of cards. */
export function uprightGridLeast(px: (n: number) => number): number {
  return uprightCellH(px) + UPRIGHT_GRID.gap;
}

/** The least height the cards stand in a grid at, in frame px: one row with its names, the gap and the
 *  next row's cards whole, their names left to scroll into view. */
export function uprightGridTurn(px: (n: number) => number): number {
  return uprightCellH(px) + UPRIGHT_GRID.gap + px(ROW.card);
}

/** How far past the grid's turning height a held handle draws it before the cards turn, either way, in
 *  frame px: half the grid's gap, so a finger resting at the turn never flaps between the two. */
export const TURN_SLACK = UPRIGHT_GRID.gap / 2;
