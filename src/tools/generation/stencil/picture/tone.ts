/*
 * A picture's colours fitted to the terrain a map can stand: the terrain palette, the tone range a
 * source is stretched over it, the nearest terrain to a colour, and heights relaxed until every
 * cell is supported.
 */
import { ELEVATION_COLORS, WATER_COLOR } from '../../../../core/game/palette';
import { hexStringToNumber } from '../../../../core/base/color';
import { TerrainType } from '../../../../core/model/types';
import { FLAT_SAFE_ELEVATION } from '../../recipe';
import { colorDistanceSq, luma } from '../color';
import { BASE_SUPPORT } from '../../../../core/game/profile';

/**
 * Lower whatever cannot stand, until everything can. In colour mode a cell's elevation is its colour,
 * so heights land in any order and V-MTN-03 refuses any cell more than `BASE_SUPPORT.reach` layers
 * above its 3x3. Heights are relaxed first: a cell above the exempt layers (`FLAT_SAFE_ELEVATION`)
 * standing more than the reach above its lowest neighbour comes down to exactly that, to a fixpoint
 * (passes only lower, zero is the floor). Off-picture cells read 0, so the edges slope to the ground. It costs the top of the ramp in the brightest places.
 */
export function relaxHeights(target: Int16Array, width: number, height: number): void {
  let moved = true;
  while (moved) {
    moved = false;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const e = target[i]!;
        if (e <= FLAT_SAFE_ELEVATION) continue;
        let lowest = e;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx, ny = y + dy;
            const n = nx < 0 || ny < 0 || nx >= width || ny >= height ? 0 : target[ny * width + nx]!;
            if (n < lowest) lowest = n;
          }
        }
        const cap = lowest + BASE_SUPPORT.reach;
        if (e > cap) { target[i] = cap; moved = true; }
      }
    }
  }
}

/**
 * What the map can be coloured with, and the whole of it.
 *
 * The terrain palette is a colour ramp already: eight greens climbing with elevation, plus one blue
 * for water. That is what makes an image mode possible without inventing anything — a cell's
 * Elevation is chosen for the colour it draws in, not for the height it means. The result reads as a
 * mosaic of the picture and is a real, buildable map underneath.
 */
interface PaletteEntry {
  type: TerrainType;
  elevation: number;
  /** Packed 0xRRGGBB, as the renderers draw it. */
  rgb: number;
}

export function terrainPalette(maxElevation: number, water = true): PaletteEntry[] {
  // With water out, a photograph's blues match the darkest greens.
  const out: PaletteEntry[] = water
    ? [{ type: TerrainType.Water, elevation: 0, rgb: hexStringToNumber(WATER_COLOR) }]
    : [];
  for (let e = 1; e <= maxElevation; e++) {
    const hex = ELEVATION_COLORS[e];
    if (hex) out.push({ type: TerrainType.Mountain, elevation: e, rgb: hexStringToNumber(hex) });
  }
  return out;
}

/** A span of tone, in luma. */
export interface ToneRange { lo: number; hi: number }

/** How much of each end of a picture's tonal range is allowed to clip when the range is measured, so
 *  one stray highlight cannot set the top of it. */
const TONE_CLIP = 0.02;

/** The tone the palette can actually draw in, from its darkest entry to its brightest. */
export function paletteToneRange(palette: readonly { rgb: number }[]): ToneRange {
  let lo = Infinity, hi = -Infinity;
  for (const entry of palette) {
    const l = luma(entry.rgb);
    if (l < lo) lo = l;
    if (l > hi) hi = l;
  }
  return lo > hi ? { lo: 0, hi: 255 } : { lo, hi };
}

/** A picture's own tonal range, robustly: the 2nd and 98th percentiles of what it is made of. */
export function sourceToneRange(lumas: readonly number[]): ToneRange {
  if (lumas.length === 0) return { lo: 0, hi: 255 };
  const sorted = [...lumas].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
  return { lo: at(TONE_CLIP), hi: at(1 - TONE_CLIP) };
}

/**
 * A range narrowed by `contrast` about its own middle — 1 leaves it alone.
 *
 * Contrast is the window, not a push away from mid-grey. What a contrast control has to decide here
 * is how much of the picture's range is spread across the palette and how much of it clips at the
 * ends: above 1 the window narrows and the extremes flatten out, below 1 it widens and the result is
 * gentler. Pushing away from mid-grey instead does nothing useful to art that has no mid-greys in it
 * — a pastel drawing pushed harder is a white drawing.
 */
export function narrowRange(range: ToneRange, contrast: number): ToneRange {
  const amount = contrast > 0 ? contrast : 1;
  if (amount === 1) return range;   // the range itself, so a caller can recognise "nothing was asked"
  const mid = (range.lo + range.hi) / 2, half = (range.hi - range.lo) / 2 / amount;
  return { lo: mid - half, hi: mid + half };
}

/**
 * The tones a picture should land on, given the palette's reach: moved into it, and squeezed only if
 * wider. A range already inside the palette stays put (the object catalogue spans white to
 * near-black). Never magnified: stretching a narrow range is a contrast decision that would amplify a
 * flat picture's noise and misplace a single-colour one; contrast is the visitor's (`narrowRange`).
 */
export function fitTarget(source: ToneRange, palette: ToneRange): ToneRange {
  // The range itself when it is already in reach, rather than one arithmetically equal to it: the
  // fit recognises "nothing to do" by comparing the two, and `lo + (hi - lo)` is not always `hi`.
  if (source.lo >= palette.lo && source.hi <= palette.hi) return source;
  const span = Math.min(source.hi - source.lo, palette.hi - palette.lo);
  const lo = Math.min(Math.max(source.lo, palette.lo), palette.hi - span);
  return { lo, hi: lo + span };
}

/**
 * The same colour at a different tone: the tone is set to `want` and the chroma is given up only as
 * far as it has to be.
 *
 * Each channel moves by the same amount, so the differences between them — which is what colour is —
 * are untouched; where that would take a channel past 0 or 255 the whole chroma is pulled in by
 * exactly as much as it must be, rather than the channel being clipped on its own (which would swing
 * the hue).
 */
export function withTone(rgb: number, want: number): number {
  const r = (rgb >> 16) & 0xff, g = (rgb >> 8) & 0xff, b = rgb & 0xff;
  const l = luma(rgb);
  let scale = 1;
  for (const c of [r - l, g - l, b - l]) {
    if (c > 0 && want + c > 255) scale = Math.min(scale, (255 - want) / c);
    else if (c < 0 && want + c < 0) scale = Math.min(scale, want / -c);
  }
  const out = (c: number): number => {
    const v = Math.round(want + (c - l) * scale);
    return v < 0 ? 0 : v > 255 ? 255 : v;
  };
  return ((out(r) << 16) | (out(g) << 8) | out(b)) >>> 0;
}

/**
 * The transform that lands a picture's tones on the ones a palette can draw. The terrain ramp runs
 * from luma 184 at layer 1 to 79 at layer 8, and pastel art lives above 200, so absolute matching
 * lands it all on layer 1. The picture's own range is stretched onto the palette's, putting outline,
 * face and shadow on different tiers. Each channel moves by the same amount, so hue survives; where
 * a channel would pass 0 or 255 the chroma is pulled in just enough, rather than clipping one channel
 * and swinging the hue.
 */
export function toneFit(from: ToneRange, to: ToneRange): (rgb: number) => number {
  // Nothing to do is not the same as doing nothing measurable. Mapping a range onto itself still
  // clamps every cell outside the measured percentiles back to them — which is 4% of the picture by
  // construction — and rounds every channel on the way through. So a picture the palette already
  // covers, which is meant to be matched exactly as it always was, would come back quietly altered
  // at its brightest and darkest cells. It has to come back untouched, byte for byte.
  if (from.lo === to.lo && from.hi === to.hi) return (rgb: number): number => rgb;
  const span = from.hi - from.lo;
  return (rgb: number): number => {
    const t = span < 1 ? 0.5 : Math.min(1, Math.max(0, (luma(rgb) - from.lo) / span));
    return withTone(rgb, to.lo + t * (to.hi - to.lo));
  };
}

/**
 * The palette entry closest to `rgb`, by distance in a channel-weighted RGB space.
 *
 * Weighted rather than plain Euclidean: the eye is far more sensitive to green than to blue, and an
 * unweighted match sent mid greens to the water blue often enough to put ponds through a photograph.
 * The weights are the usual luma coefficients, which is the cheapest thing that behaves.
 *
 * `nearestByColor` above is the same arithmetic over anything carrying an `rgb`, which is what lets
 * a picture be matched against the object catalogue as well as against the terrain ramp.
 */
export function nearestByColor<T extends { rgb: number }>(palette: readonly T[], rgb: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const entry of palette) {
    const d = colorDistanceSq(rgb, entry.rgb);
    if (d < bestD) { bestD = d; best = entry; }
  }
  return best;
}

/** The terrain-ramp match: same arithmetic, non-null for the never-empty ramp. */
export function nearestTerrain(palette: readonly PaletteEntry[], rgb: number): PaletteEntry {
  return nearestByColor(palette, rgb) ?? palette[0]!;
}
