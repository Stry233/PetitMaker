import type { CSSProperties } from 'react';
import { radii } from '../../design/styles';

/** A round seat in the field (Send, the region, the expansion door), in px. */
export const SEAT = 40;

/** A seat's box: round, borderless and of the seat's size, keeping its place in the row. */
export const SEAT_STYLE: CSSProperties = {
  width: SEAT,
  height: SEAT,
  borderRadius: radii.pill,
  flex: '0 0 auto',
  border: 'none',
  boxShadow: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
};

/** The capsule's padding around its seats and chips, in px. */
export const WELL_PAD = 6;

/** An answer row's least height and the gap between two, in px. */
export const ANSWER_ROW = 44;
export const ANSWER_GAP = 6;

/** A cell's padding, which also parts its words, its answers and its action; the same as `panel-skin.ts:CELL_PAD`. */
const ANSWERS_PAD = 14;
/** A question's sentence on one line, its action, and the line that counts the questions behind it with its margin. */
const ANSWERS_WORDS = 20;
const ANSWERS_ACTION = 44;
const ANSWERS_FOLLOWING = 34;

/** The height a question's cell takes to show `rows` answers of one line each without scrolling, with
 *  the line that counts the questions behind it where there are any. */
export function answersCellHeight(rows: number, following: boolean): number {
  return ANSWERS_PAD * 4 + ANSWERS_WORDS + rows * ANSWER_ROW + (rows - 1) * ANSWER_GAP + ANSWERS_ACTION + (following ? ANSWERS_FOLLOWING : 0);
}

/** The field at rest, in px, shared with the window's layout: one row of seats inside the capsule. */
export const FIELD_HEIGHT = SEAT + 2 * WELL_PAD;

/** The capsule's corner: a seat's own radius plus the padding around it, so the two curves share a centre. */
export const FIELD_RADIUS = FIELD_HEIGHT / 2;

/** The text's inset from the capsule's left edge, in px. */
export const WELL_LEAD_IN = 20;

/** Maximum inline field height before it scrolls and offers the expanded editor, in lines. */
export const FIELD_MAX_LINES = 4;

/** One line of the field's text, which the line-count clamp reads back. */
export const FIELD_LINE = '21px';
