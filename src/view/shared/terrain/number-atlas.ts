/**
 * The one small picture every layer number and outline is drawn from in both views: the ten digits, as
 * an outline and two fills, and a strip for each kind of line. A mark is a quad over a part of it, so a
 * change of the map moves quads and paints nothing.
 */
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';

/** Px of the atlas, a power of two each way so that its smaller copies can be made on any device. */
const SIZE = { w: 1024, h: 512 } as const;
/** A digit's tile and its font size, with room round it for its outline and for the smaller copies. */
const DIGIT = { w: 96, h: 128, font: 96 } as const;
/** A line's tile: a band half of `take` high with clear room over and under it, sampled across `take`, so
 *  that the edges of a thin line are smooth. */
const LINE = { w: 64, h: 128, band: 32, take: 64 } as const;

const DIGIT_ROWS = ['outline', 'full', 'soft'] as const;
const LINE_TILES = ['length', 'limit', 'limitOutline'] as const;
type DigitInk = (typeof DIGIT_ROWS)[number];
export type LineInk = (typeof LINE_TILES)[number];

const INK: Readonly<Record<DigitInk | LineInk, string>> = {
  outline: 'rgba(20, 40, 24, 0.7)', full: '#ffffff', soft: 'rgba(255, 255, 255, 0.85)',
  length: 'rgba(255, 255, 255, 0.85)', limit: '#ff8c00', limitOutline: 'rgba(255, 255, 255, 0.9)',
};

export interface NumberAtlas {
  canvas: HTMLCanvasElement;
  /** Each digit's step to the next one, as a share of the font size. */
  advance: readonly number[];
}

/** Paints the atlas in the face the browser has now. */
export function paintNumberAtlas(): NumberAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE.w;
  canvas.height = SIZE.h;
  const ctx = canvas.getContext('2d')!;
  ctx.font = `bold ${DIGIT.font}px ${APP_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = DIGIT.font / 7;
  DIGIT_ROWS.forEach((ink, row) => {
    ctx.fillStyle = ctx.strokeStyle = INK[ink];
    for (let d = 0; d < 10; d++) {
      const x = (d + 0.5) * DIGIT.w, y = (row + 0.5) * DIGIT.h;
      if (ink === 'outline') ctx.strokeText(String(d), x, y);
      else ctx.fillText(String(d), x, y);
    }
  });
  LINE_TILES.forEach((ink, i) => {
    ctx.fillStyle = INK[ink];
    ctx.fillRect(i * LINE.w, DIGIT_ROWS.length * DIGIT.h + (LINE.h - LINE.band) / 2, LINE.w, LINE.band);
  });
  return { canvas, advance: Array.from({ length: 10 }, (_, d) => ctx.measureText(String(d)).width / DIGIT.font) };
}

/** A part of the atlas from (u0, v0) to (u1, v1), v downward, as shares of it. */
interface AtlasPart { u0: number; v0: number; u1: number; v1: number }

/** The tile of `digit`, and its size as a share of the font size. */
export const DIGIT_TILE = { w: DIGIT.w / DIGIT.font, h: DIGIT.h / DIGIT.font } as const;
export function digitPart(ink: DigitInk, digit: number): AtlasPart {
  const row = DIGIT_ROWS.indexOf(ink);
  return { u0: digit * DIGIT.w / SIZE.w, v0: row * DIGIT.h / SIZE.h, u1: (digit + 1) * DIGIT.w / SIZE.w, v1: (row + 1) * DIGIT.h / SIZE.h };
}

/** The strip of a line's tile, clear of its ends, across `LINE_SPREAD` times the line's width. */
export const LINE_SPREAD = LINE.take / LINE.band;
export function linePart(ink: LineInk): AtlasPart {
  const left = LINE_TILES.indexOf(ink) * LINE.w, top = DIGIT_ROWS.length * DIGIT.h + (LINE.h - LINE.take) / 2;
  return { u0: (left + LINE.w / 4) / SIZE.w, v0: top / SIZE.h, u1: (left + LINE.w * 3 / 4) / SIZE.w, v1: (top + LINE.take) / SIZE.h };
}
