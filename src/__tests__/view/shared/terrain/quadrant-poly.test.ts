/** The shape of a rounded quarter cell, one derivation for both views and the outline shown before a click. */
import { describe, expect, it } from 'vitest';
import { CORNER_POS } from '../../../../core/model/corners';
import type { Corners } from '../../../../core/model/types';
import { trimmedOutline } from '../../../../view/shared/overlay/ghost-geometry';
import { cornerComplement, cornerPolygon, type Pt } from '../../../../view/shared/terrain/quadrant-poly';

/** Each quarter of a unit cell: its upper left corner, and the cell corner it holds. */
const QUARTERS = [
  { at: [0, 0], corner: [0, 0] }, { at: [0.5, 0], corner: [1, 0] },
  { at: [0, 0.5], corner: [0, 1] }, { at: [0.5, 0.5], corner: [1, 1] },
] as const;
const quarter = (i: number) => ({ x: QUARTERS[i]!.at[0], z: QUARTERS[i]!.at[1], s: 0.5, pos: CORNER_POS[i]! });

const area2 = (a: Pt, b: Pt, c: Pt): number => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
/** The signed areas of the triangles a mesher cuts `poly` into, all from its first vertex. */
const triangles = (poly: Pt[]): number[] => poly.slice(2).map((p, i) => area2(poly[0]!, poly[i + 1]!, p) / 2);
const areaOf = (poly: Pt[]): number => triangles(poly).reduce((sum, a) => sum + a, 0);
const same = (a: Pt, b: Pt): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;

describe('a rounded quarter cell', () => {
  for (const i of [0, 1, 2, 3]) {
    const pos = CORNER_POS[i]!;
    const corner: Pt = [...QUARTERS[i]!.corner];
    const middle: Pt = [0.5, 0.5];

    it(`${pos}: an outer round and a fillet part the quarter along the same curve`, () => {
      const outer = cornerPolygon('fan', quarter(i), false)!;
      const fillet = cornerPolygon('fan', quarter(i), true)!;
      expect(same(outer[0]!, middle) && same(fillet[0]!, corner)).toBe(true);
      const curve = fillet.slice(1);
      expect(curve.every((p) => outer.some((q) => same(p, q)))).toBe(true);
      for (const p of curve) expect(Math.hypot(p[0] - 0.5, p[1] - 0.5)).toBeCloseTo(0.5);
    });

    it(`${pos}: what is kept and what is cut away fill the quarter once, whole when cut into triangles from the first point`, () => {
      for (const isFillet of [false, true]) {
        const kept = cornerPolygon('fan', quarter(i), isFillet)!;
        const cut = cornerComplement('fan', quarter(i), isFillet)!;
        expect(Math.abs(areaOf(kept)) + Math.abs(areaOf(cut))).toBeCloseTo(0.25);
        expect(Math.abs(areaOf(kept)) > Math.abs(areaOf(cut)), 'only a fillet keeps the smaller part').toBe(!isFillet);
        for (const poly of [kept, cut]) {
          const signs = new Set(triangles(poly).filter((a) => Math.abs(a) > 1e-12).map(Math.sign));
          expect(signs.size, 'no triangle folds back over another').toBe(1);
        }
      }
    });

    it(`${pos}: the outline shown before the click follows the fillet it leaves`, () => {
      const corners = CORNER_POS.map((_, k) => (k === i ? 'fan' : 'empty')) as Corners;
      const outline = trimmedOutline([], [{ x: 0, y: 0, corners, patch: true }], () => false);
      const drawn = cornerPolygon('fan', quarter(i), true)!;
      const ends = outline.flatMap((e): Pt[] => [[e.ax, e.ay], [e.bx, e.by]]);
      expect(ends.every((p) => drawn.some((q) => same(p, q)))).toBe(true);
      expect(drawn.every((q) => ends.some((p) => same(p, q)))).toBe(true);
    });
  }
});
