/** How big a drawing reads and where it balances, from where its ink is. */

/** Where a glyph's ink is, measured off a raster, in its own design px; `area` is alpha-weighted coverage. */
export interface GlyphInk {
  /** The ink's bounding box inside the glyph box. */
  x: number; y: number; w: number; h: number;
  /** The ink's centre of mass. */
  gx: number; gy: number;
  /** Covered area, design px squared. */
  area: number;
  /** The eye's correction on `apparentSize`, which discounts area and enlarges sparse drawings beside dense ones. */
  trim?: number;
}

/** Where a drawing balances: halfway between its ink box's middle and its ink's centre of mass. */
export function opticalCentre(ink: GlyphInk): { x: number; y: number } {
  return { x: (ink.x + ink.w / 2 + ink.gx) / 2, y: (ink.y + ink.h / 2 + ink.gy) / 2 };
}

/** How big a drawing reads: the geometric mean of the ink's diagonal and the square root of its area. */
export function apparentSize(ink: GlyphInk): number {
  return Math.sqrt(Math.hypot(ink.w, ink.h) * Math.sqrt(ink.area));
}

/** The ink of a solid disc of diameter `d`, centred in its own box. */
export function discInk(d: number): GlyphInk {
  return { x: 0, y: 0, w: d, h: d, gx: d / 2, gy: d / 2, area: (Math.PI * d * d) / 4 };
}
