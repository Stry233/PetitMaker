/** The layer numbers as marks: flat quads over the map, each showing a part of the number atlas. */
import { layerNumeral } from '../../../i18n/terms/layer-name';
import { DIGIT_TILE, LINE_SPREAD, digitPart, linePart, type LineInk, type NumberAtlas } from './number-atlas';
import { SIDES, cellIndex, surfaceAt, type NumbersPlan, type limitSides } from './number-cells';

/** The numbers' look in cells: the layer in the middle, smaller in a cell on its patch's rim; an edge's line
 *  `edge` inside its cells, `end` short of either end, its length written at the middle, or half a cell on from a layer's number there; the limit's dashes
 *  `limit` inside its cells, two to a cell, or one line seen from far off, where dashes would blur. */
const px = (n: number): number => n / 64;
const LOOK = {
  layer: px(56), rimLayer: px(38), count: px(28), drop: px(2), edge: px(15), end: px(5), tick: px(4), line: px(2),
  limit: px(7), limitLine: px(12), limitRim: px(3), limitFarLine: px(16), dashes: [[px(6), px(26)], [px(38), px(58)]],
} as const;

/** `count` quads: `corners` holds the four corners of each in cells of the map from its upper left one round
 *  clockwise, `uvs` the same corners' places in the atlas, v downward, and `surfaces` the surface each lies on. */
export interface NumberMarks { count: number; corners: Float32Array; uvs: Float32Array; surfaces: Int16Array }

/** The marks of `plan` and of the limit, in the order they cover each other. `far` leaves the lengths out,
 *  which are too small to read there. */
export function numberMarks(plan: NumbersPlan, limits: ReturnType<typeof limitSides>, atlas: Pick<NumberAtlas, 'advance'>, far = false): NumberMarks {
  const corners: number[] = [], uvs: number[] = [], surfaces: number[] = [];
  /** A straight line of `width` from (x0, y0) to (x1, y1), along a row or a column. */
  const line = (ink: LineInk, surface: number, [x0, y0]: readonly [number, number], [x1, y1]: readonly [number, number], width: number): void => {
    const { u0, v0, u1, v1 } = linePart(ink), half = width * LINE_SPREAD / 2;
    if (y0 === y1) {
      corners.push(x0, y0 - half, x1, y0 - half, x1, y0 + half, x0, y0 + half);
      uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    } else {
      corners.push(x0 - half, y0, x0 + half, y0, x0 + half, y1, x0 - half, y1);
      uvs.push(u0, v0, u0, v1, u1, v1, u1, v0);
    }
    surfaces.push(surface);
  };
  /** `text`'s digits centred on (x, y), every outline under every fill. */
  const write = (text: string, surface: number, [x, y]: readonly [number, number], size: number, fill: 'full' | 'soft'): void => {
    const digits = [...text].map(Number), wide = digits.reduce((sum, d) => sum + atlas.advance[d]!, 0) * size;
    const w = DIGIT_TILE.w * size / 2, h = DIGIT_TILE.h * size / 2;
    for (const ink of ['outline', fill] as const) {
      let left = x - wide / 2;
      for (const d of digits) {
        const mid = left + atlas.advance[d]! * size / 2, { u0, v0, u1, v1 } = digitPart(ink, d);
        corners.push(mid - w, y - h, mid + w, y - h, mid + w, y + h, mid - w, y + h);
        uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
        surfaces.push(surface);
        left += atlas.advance[d]! * size;
      }
    }
  };

  for (const { side, x, y } of limits) {
    const { row, dx, dy } = SIDES[side], surface = surfaceAt(plan.field, x, y);
    const width = far ? LOOK.limitFarLine : LOOK.limitLine, inset = far ? width / 2 : LOOK.limit;
    const across = (row ? y : x) + (dx + dy < 0 ? inset : 1 - inset), along = row ? x : y;
    const at = (a: number): [number, number] => (row ? [along + a, across] : [across, along + a]);
    for (const [a, b] of far ? [[0, 1]] as const : LOOK.dashes) {
      if (!far) line('limitOutline', surface, at(a), at(b), width + LOOK.limitRim);
      line('limit', surface, at(a), at(b), width);
    }
  }
  for (const { x, y, layer, rim } of plan.numbers) {
    write(layerNumeral(layer), surfaceAt(plan.field, x, y), [x + 0.5, y + 0.5 + LOOK.drop], rim && !far ? LOOK.rimLayer : LOOK.layer, 'full');
  }
  const numbered = new Set(plan.numbers.map(({ x, y }) => cellIndex(plan.field, x, y)));
  for (const { side, x, y, count } of far ? [] : plan.edges) {
    const { row, dx, dy } = SIDES[side], surface = surfaceAt(plan.field, x, y);
    const start = (row ? x : y) + LOOK.end, end = start + count - 2 * LOOK.end;
    const half = (count - 1) / 2, meets = count % 2 === 1 && numbered.has(cellIndex(plan.field, row ? x + half : x, row ? y : y + half));
    const mid = (start + end) / 2 + (meets ? 0.5 : 0);
    const across = (row ? y : x) + (dx + dy < 0 ? LOOK.edge : 1 - LOOK.edge);
    const digits = String(count).length;
    const gap = row ? px(8 + 8 * digits) : px(16);
    // Beside a column the digits need their own width inside the cells.
    const inward = row || digits === 1 ? 0 : px(7) * (digits - 1) * (dx < 0 ? 1 : -1);
    const to = (along: number, off = 0): [number, number] => (row ? [along, across + off] : [across + off, along]);
    line('length', surface, to(start), to(mid - gap), LOOK.line);
    line('length', surface, to(mid + gap), to(end), LOOK.line);
    for (const a of [start, end]) line('length', surface, to(a, -LOOK.tick), to(a, LOOK.tick), LOOK.line);
    write(String(count), surface, to(mid, inward), LOOK.count, 'soft');
  }
  return { count: surfaces.length, corners: Float32Array.from(corners), uvs: Float32Array.from(uvs), surfaces: Int16Array.from(surfaces) };
}

/** Two triangles for each of `count` quads whose corners follow each other round. */
export function quadIndices(count: number): Uint16Array | Uint32Array {
  const out = count * 4 > 0x10000 ? new Uint32Array(count * 6) : new Uint16Array(count * 6);
  for (let i = 0; i < count; i++) out.set([4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3], 6 * i);
  return out;
}
