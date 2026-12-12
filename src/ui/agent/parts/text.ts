import type { CSSProperties } from 'react';
import { font } from '../../design/styles';
import { INK, MUTED, PLATE_INK } from '../../design/tokens';
import { LINE_HEIGHT, roleFont } from '../../design/text-weight';

/** The window's four kinds of text: a view's title, a row's name, a sentence to read, and a caption beside or beneath one. */
export const text = {
  title: { ...roleFont('head'), fontFamily: font.family, color: INK, lineHeight: LINE_HEIGHT.snug, margin: 0 },
  label: { ...roleFont('label'), fontFamily: font.family, color: INK, lineHeight: 1.3, margin: 0 },
  body: { ...roleFont('body'), fontFamily: font.family, color: PLATE_INK, lineHeight: 1.5, margin: 0 },
  note: { ...roleFont('caption'), fontFamily: font.family, color: MUTED, lineHeight: 1.3, margin: 0 },
} satisfies Record<string, CSSProperties>;

/** A line cut with an ellipsis where it runs out of room. */
export const ONE_LINE: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

/** Text that wraps onto a second line, breaking inside a word where it must, and is cut with an ellipsis after it. */
export const TWO_LINES: CSSProperties = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' };

/** Digits of one width, so a number that changes does not move its neighbours. */
export const FIGURES: CSSProperties = { fontVariantNumeric: 'tabular-nums' };
