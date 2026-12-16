/**
 * A drawing as draw_area reads it: its limits, its marks and legend, rows of text read into ground and
 * pieces, the mirror and the tile that complete it, the fit of ragged rows, and layers of shapes
 * painted into rows.
 */
import { ROTATIONS, type CatalogItem, type Rotation } from '../../../core/model/types';
import { getRotatedSize } from '../../../core/grid/footprint';
import { isBridge, isRamp } from '../../../core/model/catalog/traits';
import { getOfferedItem } from '../../../state/catalog/catalog';
import { orientedFacing } from '../../../core/domain/terrain/facing';
import { namedId } from '../feedback';
import { int, num, obj, oneOf, req, str, type Infer } from '../schema';

export const MAX_ROWS = 80;
export const MAX_COLUMNS = 96;
export const MAX_CELLS = 6500;
/** The most cells a ground-only drawing at a scale may mark: the open ground of a whole island. */
export const MAX_GROUND_CELLS = 20000;
/** The most cells a character may stand for on a side. */
export const MAX_SCALE = 6;

/** What one mark lays on its cell: ground, things, or both. */
export interface Mark {
  ground?: { water: true; level?: number } | { water: false; level: number };
  things: { id: string; item: CatalogItem; rotation?: Rotation }[];
}

/** The marks that leave a cell alone: the blank ones always, and the edge and object glyphs of a map read unless the legend gives them a meaning. */
const BLANK = new Set(['.', ' ']);
const LEAVE = new Set([...BLANK, '=', '^', 'o', 'P']);

function builtIn(mark: string): Mark | null {
  if (mark === '~') return { ground: { water: true }, things: [] };
  if (mark >= '0' && mark <= '9') return { ground: { water: false, level: Number(mark) }, things: [] };
  return null;
}

/** One legend line, `T=tree-apple` or `a=1+path-stone` or `h=house-id@90`, as its mark, or the problem with it. */
export function legendEntry(line: string): { mark: string; is: Mark } | string {
  const cut = line.indexOf('=');
  const mark = line.slice(0, cut).trim();
  if (cut < 1 || [...mark].length !== 1) return `legend line "${line}" must read <one character>=<what it is>`;
  if (BLANK.has(mark) || builtIn(mark)) return `"${mark}" already has a meaning and cannot be redefined; pick a letter`;
  const is: Mark = { things: [] };
  for (const raw of line.slice(cut + 1).split('+')) {
    const part = raw.trim();
    if (!part) continue;
    const level = /^(?:level\s*)?(\d)$/.exec(part);
    const water = /^water(?:\s*(\d))?$/.exec(part);
    if (level) { is.ground = { water: false, level: Number(level[1]) }; continue; }
    if (water) { is.ground = { water: true, ...(water[1] ? { level: Number(water[1]) } : {}) }; continue; }
    const [id = '', turn] = part.split('@');
    const item = getOfferedItem(id.trim());
    if (!item) return `legend "${mark}": unknown catalogId ${namedId(id)}, use ids from the CATALOG section`;
    const rotation = turn === undefined ? undefined : ROTATIONS.find((r) => r === Number(turn));
    if (turn !== undefined && rotation === undefined) return `legend "${mark}": rotation must be one of ${ROTATIONS.join(', ')}`;
    is.things.push({ id: id.trim(), item, ...(rotation === undefined ? {} : { rotation }) });
  }
  if (!is.ground && is.things.length === 0) return `legend "${mark}" names nothing`;
  return { mark, is };
}

/** One thing to place, by its top-left cell in the drawing. */
export interface Piece { mark: string; id: string; item: CatalogItem; rotation: Rotation; c: number; r: number; w: number; h: number }

/** The facing a piece takes in the mirror image across a vertical line (`x`) or a horizontal one, by the rule a flipped blueprint follows. */
const flipped = (p: Piece, axis: 'x' | 'y'): Rotation => orientedFacing(p.rotation, p.item, { mirror: true, quarters: axis === 'x' ? 0 : 2 });

/** The drawing as given: the ground mark of every cell and the pieces standing on it. */
interface Drawing { w: number; h: number; ground: (Mark['ground'] | undefined)[][]; pieces: Piece[] }

export function readDrawing(rows: readonly string[], legend: ReadonlyMap<string, Mark>): Drawing | string {
  const grid = rows.map((row) => [...row]);
  const h = grid.length, w = Math.max(...grid.map((row) => row.length));
  const ground: Drawing['ground'] = grid.map(() => new Array<Mark['ground'] | undefined>(w).fill(undefined));
  const pieces: Piece[] = [];
  const taken = grid.map(() => new Array<boolean>(w).fill(false));
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const mark = grid[r]![c] ?? '.';
      if (LEAVE.has(mark) && !legend.has(mark)) continue;
      const is = builtIn(mark) ?? legend.get(mark);
      if (!is) return `row ${r + 1} uses "${mark}", which the legend does not define`;
      ground[r]![c] = is.ground;
      if (taken[r]![c]) continue;
      for (const thing of is.things) {
        const big = thing.item.width > 1 || thing.item.height > 1;
        if (!big || isBridge(thing.item) || isRamp(thing.item)) {
          pieces.push({ mark, id: thing.id, item: thing.item, rotation: thing.rotation ?? 0, c, r, w: 1, h: 1 });
          continue;
        }
        // A larger item is one mark at its top-left cell, or a block of its mark at its size.
        let bw = 1, bh = 1;
        while (grid[r]![c + bw] === mark) bw++;
        while (grid[r + bh]?.[c] === mark) bh++;
        const upright = getRotatedSize(thing.item, 0), turned = getRotatedSize(thing.item, 90);
        let rotation = thing.rotation ?? 0;
        if (bw * bh > 1) {
          const size = getRotatedSize(thing.item, rotation);
          if (bw === size.w && bh === size.h) { /* drawn at its size */ }
          else if (thing.rotation === undefined && thing.item.rotatable && bw === turned.w && bh === turned.h) rotation = 90;
          else return `"${mark}" (${thing.id}) is ${upright.w}x${upright.h}: draw it as one mark at its top-left cell or as a block of exactly that size, not ${bw}x${bh} at row ${r + 1}`;
          for (let dr = 0; dr < bh; dr++) for (let dc = 0; dc < bw; dc++) taken[r + dr]![c + dc] = true;
        }
        const size = getRotatedSize(thing.item, rotation);
        pieces.push({ mark, id: thing.id, item: thing.item, rotation, c, r, w: size.w, h: size.h });
      }
    }
  }
  return { w, h, ground, pieces };
}

/** The drawing completed by its mirror image across the right edge (`x`) or the bottom edge; `shared` keeps the last column or row as the middle, drawn once. */
export function mirrored(d: Drawing, axis: 'x' | 'y', shared: boolean): Drawing {
  const span = axis === 'x' ? d.w : d.h;
  const full = shared ? span * 2 - 1 : span * 2;
  const w = axis === 'x' ? full : d.w, h = axis === 'y' ? full : d.h;
  const ground: Drawing['ground'] = Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => {
    const sr = axis === 'y' && r >= d.h ? full - 1 - r : r, sc = axis === 'x' && c >= d.w ? full - 1 - c : c;
    return d.ground[sr]?.[sc];
  }));
  const pieces = [...d.pieces];
  for (const p of d.pieces) {
    const at = axis === 'x' ? p.c : p.r, size = axis === 'x' ? p.w : p.h;
    const twin = full - (at + size);
    // A piece lying across the mirror line is itself the middle and stands once.
    if (twin < at + size) continue;
    pieces.push(axis === 'x' ? { ...p, c: twin, rotation: flipped(p, 'x') } : { ...p, r: twin, rotation: flipped(p, 'y') });
  }
  return { w, h, ground, pieces };
}

/** The drawing laid `columns` across and `rows` down, `gapX` and `gapY` untouched cells between copies. */
export function tiled(d: Drawing, columns: number, rows: number, gapX: number, gapY: number): Drawing {
  const w = d.w * columns + gapX * (columns - 1), h = d.h * rows + gapY * (rows - 1);
  const ground: Drawing['ground'] = Array.from({ length: h }, () => new Array<Mark['ground'] | undefined>(w).fill(undefined));
  const pieces: Piece[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const ox = i * (d.w + gapX), oy = j * (d.h + gapY);
      d.ground.forEach((row, r) => row.forEach((g, c) => { if (g) ground[oy + r]![ox + c] = g; }));
      for (const p of d.pieces) pieces.push({ ...p, c: p.c + ox, r: p.r + oy });
    }
  }
  return { w, h, ground, pieces };
}

/** The characters a drawn part must span on one side for one copy of `one` cells: the half rounded up when mirrored; undefined when no area names it or the cells do not divide by `scale`. */
export function drawnSpan(one: number | undefined, mirrors: boolean, scale: number): number | undefined {
  if (one === undefined || Number.isNaN(one)) return undefined;
  const cells = mirrors ? Math.ceil(one / 2) : one;
  return cells % scale === 0 ? cells / scale : undefined;
}

/** `nums` as words: `row 3`, `rows 3 and 7`, `rows 1, 2 and 5`, the rest counted past six. */
function rowWords(nums: readonly number[]): string {
  if (nums.length === 1) return `row ${nums[0]}`;
  const shown = nums.slice(0, 6), more = nums.length - shown.length;
  return more > 0 ? `rows ${shown.join(', ')} and ${more} more` : `rows ${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** The most common row length, the longer on a tie. */
function usualLength(rows: readonly string[][]): number {
  const seen = new Map<number, number>();
  for (const row of rows) seen.set(row.length, (seen.get(row.length) ?? 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0];
}

/** Rows padded with "." (left as it is) or cropped to `want`, ragged rows to the longest where no side is named, with what was done in words;
 *  `far` where the rows miss a named side by more than a third, so the drawing targets another area. */
export function fitRows(
  rows: string[][], want: { w?: number; h?: number },
): { rows: string[]; notes: string[] } | { far: { w: number; h: number }; want: { w: number; h: number } } {
  const usual = usualLength(rows);
  const off = (got: number, side?: number): boolean => side !== undefined && Math.abs(got - side) > Math.max(1, side / 3);
  if (off(usual, want.w) || off(rows.length, want.h)) {
    return { far: { w: usual, h: rows.length }, want: { w: want.w ?? usual, h: want.h ?? rows.length } };
  }
  const w = want.w ?? Math.max(...rows.map((row) => row.length)), h = want.h ?? rows.length;
  const notes: string[] = [];
  const byDelta = new Map<number, number[]>();
  rows.slice(0, h).forEach((row, i) => { if (row.length !== w) byDelta.set(row.length - w, [...byDelta.get(row.length - w) ?? [], i + 1]); });
  for (const [delta, nums] of [...byDelta].sort((a, b) => a[0] - b[0])) {
    const were = nums.length === 1 ? 'was' : 'were';
    notes.push(`${rowWords(nums)} ${were} ${Math.abs(delta)} ${delta < 0 ? 'short' : 'long'} and ${were} ${delta < 0 ? 'padded' : 'cropped'} on the right`);
  }
  const extra = rows.length - h;
  if (extra < 0) notes.push(`${-extra} row${extra === -1 ? ' was' : 's were'} missing and ${extra === -1 ? 'was' : 'were'} added blank at the bottom`);
  if (extra > 0) notes.push(`${extra} row${extra === 1 ? ' was' : 's were'} past the area and ${extra === 1 ? 'was' : 'were'} cropped at the bottom`);
  const fit = Array.from({ length: h }, (_, i) => {
    const row = rows[i] ?? [];
    return row.length >= w ? row.slice(0, w).join('') : row.join('') + '.'.repeat(w - row.length);
  });
  return { rows: fit, notes };
}

export const MAX_LAYERS = 64;

export const layerField = obj({
  shape: req(oneOf(['rect', 'ring', 'circle', 'line'])),
  x1: int(), y1: int(), x2: int(), y2: int(),
  cx: num(), cy: num(), rx: num({ min: 0 }), ry: num({ min: 0 }),
  width: int({ min: 1, max: 20 }),
  mark: req(str()),
  alt: str(),
  every: int({ min: 2, max: 20 }),
});
type Layer = Infer<typeof layerField>;

/** The cells a layer covers: its box, the cell `every` counts from and the test of a cell. */
interface LayerShape { x1: number; y1: number; x2: number; y2: number; ax: number; ay: number; has: (x: number, y: number) => boolean }

/** A layer's shape, or the problem with it. */
function layerShape(l: Layer, n: number): LayerShape | string {
  if (l.shape === 'circle') {
    if (l.cx === undefined || l.cy === undefined || l.rx === undefined) return `layer ${n}: a circle needs cx, cy and rx`;
    // Radii reach to the outer edge of the last cell, so integer values span exactly cx-rx..cx+rx.
    const cx = l.cx, cy = l.cy, rx = l.rx + 0.5, ry = (l.ry ?? l.rx) + 0.5;
    return {
      x1: Math.ceil(cx - rx), y1: Math.ceil(cy - ry), x2: Math.floor(cx + rx), y2: Math.floor(cy + ry), ax: Math.round(cx), ay: Math.round(cy),
      has: (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1,
    };
  }
  if (l.x1 === undefined || l.y1 === undefined || l.x2 === undefined || l.y2 === undefined) return `layer ${n}: a ${l.shape} needs x1, y1, x2 and y2`;
  const w = l.width ?? 1;
  const lx = Math.min(l.x1, l.x2), hx = Math.max(l.x1, l.x2), ly = Math.min(l.y1, l.y2), hy = Math.max(l.y1, l.y2);
  if (l.shape !== 'line') {
    const ring = l.shape === 'ring';
    return { x1: lx, y1: ly, x2: hx, y2: hy, ax: lx, ay: ly, has: (x, y) => !ring || x - lx < w || hx - x < w || y - ly < w || hy - y < w };
  }
  const { x1, y1 } = l, dx = l.x2 - x1, dy = l.y2 - y1, len2 = dx * dx + dy * dy, reach = Math.floor(w / 2);
  return {
    x1: lx - reach, y1: ly - reach, x2: hx + reach, y2: hy + reach, ax: x1, ay: y1,
    has: (x, y) => {
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
      return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) <= w / 2 + 1e-9;
    },
  };
}

const mod = (v: number, n: number): number => ((v % n) + n) % n;

/** The layers painted in order onto their area as rows, only the half or quarter a mirror completes; or the problem with them. */
export function paintLayers(
  layers: readonly Layer[], legend: ReadonlyMap<string, Mark>,
  area: { x?: number; y?: number; x2?: number; y2?: number }, mirrors: { x: boolean; y: boolean },
):{ x: number; y: number; x2: number; y2: number; rows: string[][] } | string {
  const shapes = [];
  for (const [i, l] of layers.entries()) {
    for (const mark of [l.mark, l.alt]) {
      if (mark === undefined) continue;
      if ([...mark].length !== 1) return `layer ${i + 1}: a mark is one character, got "${mark}"`;
      if (!BLANK.has(mark) && !builtIn(mark) && !legend.has(mark)) return `layer ${i + 1} uses "${mark}", which the legend does not define`;
    }
    const shape = layerShape(l, i + 1);
    if (typeof shape === 'string') return shape;
    shapes.push(shape);
  }
  const x = area.x ?? Math.min(...shapes.map((s) => s.x1)), y = area.y ?? Math.min(...shapes.map((s) => s.y1));
  const x2 = area.x2 ?? Math.max(...shapes.map((s) => s.x2)), y2 = area.y2 ?? Math.max(...shapes.map((s) => s.y2));
  const w = x2 - x + 1, h = y2 - y + 1;
  if (w < 1 || h < 1) return `the area (${x},${y})-(${x2},${y2}) is empty`;
  if (w > MAX_COLUMNS * 2 || h > MAX_ROWS * 2) return `a drawing is at most ${MAX_COLUMNS} columns by ${MAX_ROWS} rows; draw the place in parts.`;
  const grid = Array.from({ length: h }, () => new Array<string>(w).fill('.'));
  for (const [i, s] of shapes.entries()) {
    if (s.x1 < x || s.y1 < y || s.x2 > x2 || s.y2 > y2) return `layer ${i + 1} reaches past the area (${x},${y})-(${x2},${y2}); name a larger area or move the layer. Nothing was drawn.`;
    const l = layers[i]!;
    for (let cy = s.y1; cy <= s.y2; cy++) {
      for (let cx = s.x1; cx <= s.x2; cx++) {
        if (!s.has(cx, cy)) continue;
        const on = l.every ? mod(cx - s.ax, l.every) === 0 && mod(cy - s.ay, l.every) === 0 : l.alt === undefined || mod(cx + cy, 2) === 0;
        const mark = on ? l.mark : l.alt;
        if (mark !== undefined) grid[cy - y]![cx - x] = mark;
      }
    }
  }
  const rows = grid.slice(0, mirrors.y ? Math.ceil(h / 2) : h).map((row) => row.slice(0, mirrors.x ? Math.ceil(w / 2) : w));
  return { x, y, x2, y2, rows };
}
