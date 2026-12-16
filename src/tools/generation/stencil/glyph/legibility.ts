/*
 * Whether a glyph laid as cells can still be read: the room a script's strokes need, and what the laid
 * cells measure (the daylight between strokes, their separation, density and pieces).
 */
import type { Stencil } from '../../recipe';
import { isEmojiGrapheme } from './text-segments';
import { graphemes } from '../../../../core/base/text';
import { NEIGHBORS4_NESW } from '../../../../core/grid/directions';
import { labelComponents } from '../../../../core/grid/cell-sets';
import { boundsWhere } from '../../../../core/grid/rect';
import { covered } from '../stencil';

/** What kind of shape the characters are, which is what decides how much room the strokes need. */
type Script = 'simple' | 'dense' | 'picture';

/**
 * Ideographs, kana and hangul pack many strokes into one square; a picture (emoji, symbols drawn in
 * colour) is not made of strokes at all, so neither a weight nor a floor under one means anything
 * to it.
 *
 * Read from code points rather than from a locale: the string is what is being drawn.
 */
export function scriptOf(text: string): Script {
  if (graphemes(text).some(isEmojiGrapheme)) return 'picture';
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text) ? 'dense' : 'simple';
}

/**
 * Conservative per-glyph floors derived from the fidelity matrix: isolated simple glyphs need 8
 * cells, adjacent simple glyphs 10, and dense scripts 14. A rendered card may admit an easier glyph
 * below these blanket floors through `glyphSurvives`.
 */
const GLYPH_FLOOR = { alone: 8, together: 10, dense: 14 } as const;

function textMinSide(text: string): number {
  if (scriptOf(text) === 'dense') return GLYPH_FLOOR.dense;
  return graphemes(text).length > 1 ? GLYPH_FLOOR.together : GLYPH_FLOOR.alone;
}

/** Minimum ink span used only to decide whether a glyph can spare an outer air cell. */
const INK_MIN = { simple: 5, dense: 13, picture: 5 } as const;

/** Keep one outer cell only when the remaining box still fits the script's minimum ink span. */
export function airCells(text: string, box: { width: number; height: number }): number {
  const glyphs = Math.max(1, graphemes(text).length);
  const withAir = Math.min(box.height - AIR_CELLS, (box.width - AIR_CELLS) / glyphs);
  return withAir >= INK_MIN[scriptOf(text)] ? AIR_CELLS : 0;
}

/** The air a region large enough to spare it leaves around the ink. */
const AIR_CELLS = 1;

/** Minimum box accounts for the width divided among all characters. */
export function textMinBox(text: string): { width: number; height: number } {
  const side = textMinSide(text);
  return { width: side * Math.max(1, graphemes(text).length), height: side };
}

/**
 * Whether covering (x, y) would close a letter's own daylight rather than fill a dent in a stroke.
 *
 * A channel and a notch look the same from one cell, and the difference is in the walls. A notch
 * bitten out of a stroke has the stroke's own body either side of it — ink that carries on past the
 * cell that touches the notch. A gap between two strokes has one cell of stroke either side and then
 * open ground, since that is what a stroke at this size is. So a promotion whose ink neighbours face
 * each other across the cell is refused unless one of those two walls is more than a cell thick.
 *
 * The test is on the pairs, not on the count: a dent in the top of a bar has ink east and west of it
 * and the bar continues past both, which is a wall two cells deep in the direction that matters.
 */
export function bridgesDaylight(s: Stencil, x: number, y: number): boolean {
  const ink = (cx: number, cy: number): boolean => covered(s, cx, cy);
  // A cell with ink on all four sides is a pinhole in a stroke, whatever the walls are like: there is
  // no daylight there to close, since nothing reaches it in the first place.
  if (NEIGHBORS4_NESW.every(([dx, dy]) => ink(x + dx, y + dy))) return false;
  for (const [dx, dy] of [[0, 1], [1, 0]] as const) {
    if (!ink(x - dx, y - dy) || !ink(x + dx, y + dy)) continue;
    if (!ink(x - 2 * dx, y - 2 * dy) && !ink(x + 2 * dx, y + 2 * dy)) return true;
  }
  return false;
}

/**
 * Ink runs along one row or column: how many separate pieces of the shape it crosses.
 *
 * Two strokes with daylight between them are two runs; the same two fused are one. That makes this
 * the reading behind "the path is clear" — a letter is legible when its strokes are still separate
 * things, and a stencil loses that long before it loses a counter.
 */
export function runsAlong(s: Stencil, lane: number, vertical: boolean): number {
  const n = vertical ? s.height : s.width;
  let runs = 0, was = false;
  for (let i = 0; i < n; i++) {
    const on = vertical ? covered(s, lane, i) : covered(s, i, lane);
    if (on && !was) runs++;
    was = on;
  }
  return runs;
}

/**
 * How much of the drawing's stroke separation a quantised shape still carries: 1 where every row and
 * column crosses as many pieces as the drawing did. `runsRow` and `runsCol` must come from a higher
 * resolution, since a weight that fuses two strokes fuses them in any picture at that weight; an M's
 * fusion shows in no count of pieces, counters or outline damage. A share, because a stroke meeting
 * another (an N's diagonal) is the letter: a junction costs a little, a filled letter most of it.
 */
export function separationOf(
  s: Stencil, runsRow: readonly number[], runsCol: readonly number[], shift: readonly [number, number] = [0, 0],
): number {
  const [dx, dy] = shift;
  let had = 0, kept = 0;
  for (let y = 0; y < s.height; y++) {
    const want = runsRow[y - dy] ?? 0;
    const got = runsAlong(s, y, false);
    // A line the shape does not reach at all is an extent difference, which other readings answer
    // for; only a line it is on can have lost a gap.
    if (want > 0 && got > 0) { had += want; kept += Math.min(got, want); }
  }
  for (let x = 0; x < s.width; x++) {
    const want = runsCol[x - dx] ?? 0;
    const got = runsAlong(s, x, true);
    if (want > 0 && got > 0) { had += want; kept += Math.min(got, want); }
  }
  return had ? kept / had : 1;
}

/**
 * How much of the shape's own bounding box is ink.
 *
 * A letter is mostly not ink. Its strokes are what the eye follows and the ground between them is
 * what makes them followable, so past about three quarters of the box the strokes have eaten the gaps
 * and the shape reads as a slab with dents in it. Measured over the ink's own box rather than the
 * region, since a letter narrower than its region would otherwise read as light for being small.
 */
export function densityOf(s: Stencil): number {
  let ink = 0;
  const box = boundsWhere(s.width, s.height, (x, y) => covered(s, x, y) && ++ink > 0);
  return box ? ink / (box.w * box.h) : 0;
}

/**
 * The pieces a shape is in, counted the way the map counts them: two cells meeting at a corner alone
 * are two blocks with ground between them.
 */
export function piecesOf(s: Stencil): number {
  const mask = new Uint8Array(s.width * s.height);
  for (let i = 0; i < mask.length; i++) mask[i] = covered(s, i % s.width, (i / s.width) | 0) ? 1 : 0;
  return labelComponents(mask, s.width, s.height).sizes.length - 1;
}

/**
 * The bars a drawn glyph has to clear to be worth building, written once: every committed letter is
 * held to them and the shelf's card gate asks the same of a typed letter
 * (`glyph/judge.ts:glyphSurvives`). Each bar sits a little past the worst passing letter, as
 * headroom for letters outside the matrix, and well clear of the failing ones.
 */
export const GLYPH_LEGIBLE = { separation: 0.7, density: 0.8 } as const;

/** What a drawn glyph came out as, against what the drawing itself holds. */
export interface GlyphReading {
  separation: number;
  density: number;
  /** Pieces the quantised shape is in, and pieces the drawing is in. */
  pieces: number;
  wholePieces: number;
  /** Whether the drawing gave this shape more than one stroke across some line of it. */
  multiStroke: boolean;
}

/**
 * Whether a drawn glyph is worth building, from those numbers alone: the one decision, so the shelf
 * cannot offer a letter that reads as illegible.
 *
 * Three bars, and the pieces are the one a share cannot see. Separation is summed over every row and
 * column, so two letters fusing into each other costs a couple of runs out of a whole row and comes
 * back at 0.9 while the word arrives as fewer pieces than it has letters. What a row of letters loses first is not the ground inside a
 * letter but the ground between them, and that is a count of pieces rather than a proportion of runs.
 *
 * Density is asked only of a shape the drawing gave more than one stroke to, since a bare stem fills
 * its own box by definition.
 */
export function glyphLegible(r: GlyphReading): boolean {
  if (r.pieces < r.wholePieces) return false;
  if (r.separation < GLYPH_LEGIBLE.separation) return false;
  return !r.multiStroke || r.density <= GLYPH_LEGIBLE.density;
}
