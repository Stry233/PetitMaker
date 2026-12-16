/**
 * The script's geometry: rectangles of object cells and the arithmetic a design needs of them, so a
 * script derives every coordinate from a rectangle it named once. Pure: nothing here reads the map.
 */
import { PLANET_MAX_CELLS } from '../../../core/model/planet/planet';

export interface Cell { x: number; y: number }
type Axis = 'x' | 'y';
/** A band size: cells, or '*' for an equal share of what the numbers leave. */
type Size = number | '*';
type Insets = { l?: number; t?: number; r?: number; b?: number };

const int = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} must be a number, got ${String(v)}`);
  return Math.round(v);
};

/** How far from a map's first cell a rectangle may reach: one largest map's side before it and two after, so arithmetic past an edge stays exact. The kit walks a rectangle's cells, so its size is never the caller's to choose. */
const REACH = PLANET_MAX_CELLS;
const within = (v: number): number => Math.min(Math.max(v, -REACH), 2 * REACH - 1);

/** A rectangle of cells, corners inclusive. */
export class Rect {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** What the rectangle could not do exactly, such as a centre that parity makes impossible. */
  note?: string;
  /** The rectangle this one was cut from first, which it mirrors within when no other is named. */
  frame?: Rect;

  constructor(x1: number, y1: number, x2: number, y2: number, note?: string) {
    const ax = int(x1, 'x1'), bx = int(x2, 'x2'), ay = int(y1, 'y1'), by = int(y2, 'y2');
    this.x1 = within(Math.min(ax, bx)); this.x2 = within(Math.max(ax, bx));
    this.y1 = within(Math.min(ay, by)); this.y2 = within(Math.max(ay, by));
    const cut = [ax, bx, ay, by].some((v) => v !== within(v));
    if (note || cut) this.note = [note, cut ? 'cut to what a map can hold' : undefined].filter(Boolean).join('; ');
    // The corners never change after this, whoever holds the rectangle: its size was bounded here.
    for (const corner of ['x1', 'y1', 'x2', 'y2']) Object.defineProperty(this, corner, { writable: false, configurable: false });
  }

  /** A rectangle derived from this one, mirroring within the same frame. */
  private make(x1: number, y1: number, x2: number, y2: number, note?: string): Rect {
    const made = new Rect(x1, y1, x2, y2, note);
    if (this.frame) made.frame = this.frame;
    return made;
  }

  get w(): number { return this.x2 - this.x1 + 1; }
  get h(): number { return this.y2 - this.y1 + 1; }
  /** The middle column; the left of the two middle columns when the width is even. */
  get cx(): number { return Math.floor((this.x1 + this.x2) / 2); }
  get cy(): number { return Math.floor((this.y1 + this.y2) / 2); }
  get area(): number { return this.w * this.h; }
  get width(): number { return this.w; }
  get height(): number { return this.h; }

  /** Shrunk by n on every side, or by {l,t,r,b}; a negative n grows. */
  inset(n: number | Insets = 1): Rect {
    const by = typeof n === 'number' ? { l: n, t: n, r: n, b: n } : n;
    const x1 = this.x1 + (by.l ?? 0), y1 = this.y1 + (by.t ?? 0), x2 = this.x2 - (by.r ?? 0), y2 = this.y2 - (by.b ?? 0);
    if (x2 < x1 || y2 < y1) throw new Error(`inset(${JSON.stringify(n)}) leaves nothing of ${this.toString()}`);
    return this.make(x1, y1, x2, y2);
  }

  grow(n: number | Insets = 1): Rect {
    const by = typeof n === 'number' ? { l: n, t: n, r: n, b: n } : n;
    return this.make(this.x1 - (by.l ?? 0), this.y1 - (by.t ?? 0), this.x2 + (by.r ?? 0), this.y2 + (by.b ?? 0));
  }

  /** The band n cells deep along one side, inside the rectangle. */
  left(n = 1): Rect { return this.make(this.x1, this.y1, this.x1 + Math.min(n, this.w) - 1, this.y2); }
  right(n = 1): Rect { return this.make(this.x2 - Math.min(n, this.w) + 1, this.y1, this.x2, this.y2); }
  top(n = 1): Rect { return this.make(this.x1, this.y1, this.x2, this.y1 + Math.min(n, this.h) - 1); }
  bottom(n = 1): Rect { return this.make(this.x1, this.y2 - Math.min(n, this.h) + 1, this.x2, this.y2); }

  /** Bands from top to bottom: a number is rows, '*' an equal share of the rest. */
  rows(...sizes: (Size | Size[])[]): Rect[] {
    return split(sizes.flat(), this.h, `rows of ${this.toString()}`).map(([from, to]) => this.make(this.x1, this.y1 + from, this.x2, this.y1 + to));
  }

  /** Bands from left to right. */
  cols(...sizes: (Size | Size[])[]): Rect[] {
    return split(sizes.flat(), this.w, `cols of ${this.toString()}`).map(([from, to]) => this.make(this.x1 + from, this.y1, this.x1 + to, this.y2));
  }

  /** A w by h rectangle centred here. Where parity allows no true centre it sits half a cell up or left and carries a note. */
  center(w: number = this.w, h: number = this.h): Rect {
    if (w > this.w || h > this.h) throw new Error(`center(${w},${h}) does not fit in ${this.toString()}`);
    const offX = this.w - w, offY = this.h - h;
    const notes: string[] = [];
    if (offX % 2 !== 0) notes.push(`width ${w} has no exact centre in ${this.w} columns (use ${w + 1 <= this.w ? `${w - 1} or ${w + 1}` : w - 1}); placed half a cell left`);
    if (offY % 2 !== 0) notes.push(`height ${h} has no exact centre in ${this.h} rows (use ${h + 1 <= this.h ? `${h - 1} or ${h + 1}` : h - 1}); placed half a cell up`);
    const x1 = this.x1 + Math.floor(offX / 2), y1 = this.y1 + Math.floor(offY / 2);
    return this.make(x1, y1, x1 + w - 1, y1 + h - 1, notes.join('; ') || undefined);
  }

  centre(w?: number, h?: number): Rect { return this.center(w, h); }

  /** The mirror image within `within` (the frame the rectangle was cut from when none is named): 'x' swaps left and right, 'y' top and bottom. */
  mirror(axis: Axis, within: Rect | undefined = this.frame): Rect {
    if (!(within instanceof Rect)) throw new Error('mirror(axis, within) needs the rectangle to mirror within');
    if (axis === 'x') return this.make(within.x1 + within.x2 - this.x2, this.y1, within.x1 + within.x2 - this.x1, this.y2);
    if (axis === 'y') return this.make(this.x1, within.y1 + within.y2 - this.y2, this.x2, within.y1 + within.y2 - this.y1);
    throw new Error(`mirror axis must be 'x' or 'y', got ${String(axis)}`);
  }

  shift(dx = 0, dy = 0): Rect { return this.make(this.x1 + dx, this.y1 + dy, this.x2 + dx, this.y2 + dy); }

  /** The border, `width` cells deep, as cells. */
  ring(width = 1): Cell[] & { cells(): Cell[] } {
    const inner = this.w > 2 * width && this.h > 2 * width ? this.inset(width) : null;
    const list = this.cells().filter((c) => !inner || !inner.contains(c));
    // A script that asks the ring for its cells, as it asks a rectangle, gets the list itself.
    return Object.assign(list, { cells: () => list });
  }

  /** Every cell in row order; with `every` n, each n-th column and row from the top-left. */
  cells(opts: { every?: number } | number = {}): Cell[] {
    const every = Math.max(1, typeof opts === 'number' ? opts : opts.every ?? 1);
    const out: Cell[] = [];
    for (let y = this.y1; y <= this.y2; y += every) for (let x = this.x1; x <= this.x2; x += every) out.push({ x, y });
    return out;
  }

  contains(a: number | Cell | Rect, y?: number): boolean {
    if (a instanceof Rect) return a.x1 >= this.x1 && a.x2 <= this.x2 && a.y1 >= this.y1 && a.y2 <= this.y2;
    const c = typeof a === 'number' ? { x: a, y: y ?? NaN } : a;
    return c.x >= this.x1 && c.x <= this.x2 && c.y >= this.y1 && c.y <= this.y2;
  }

  /** The shared part, or null where the two do not meet. */
  intersect(o: Rect): Rect | null {
    const x1 = Math.max(this.x1, o.x1), y1 = Math.max(this.y1, o.y1), x2 = Math.min(this.x2, o.x2), y2 = Math.min(this.y2, o.y2);
    return x2 < x1 || y2 < y1 ? null : this.make(x1, y1, x2, y2);
  }

  union(o: Rect): Rect {
    return this.make(Math.min(this.x1, o.x1), Math.min(this.y1, o.y1), Math.max(this.x2, o.x2), Math.max(this.y2, o.y2));
  }

  toString(): string {
    return `(${this.x1},${this.y1})-(${this.x2},${this.y2}) ${this.w}x${this.h}${this.note ? ` [${this.note}]` : ''}`;
  }

  toJSON(): { x1: number; y1: number; x2: number; y2: number } {
    return { x1: this.x1, y1: this.y1, x2: this.x2, y2: this.y2 };
  }
}

/** `total` cells cut into bands of `sizes`, each as its first and last offset. */
function split(sizes: Size[], total: number, what: string): [number, number][] {
  if (sizes.length === 0) throw new Error(`${what}: give the band sizes, numbers and '*'`);
  const fixed = sizes.reduce<number>((sum, s) => sum + (s === '*' ? 0 : int(s, 'a band size')), 0);
  const stars = sizes.filter((s) => s === '*').length;
  if (fixed > total || (stars > 0 && fixed + stars > total)) throw new Error(`${what}: bands ${sizes.join(',')} need more than ${total}`);
  const rest = total - fixed;
  const share = stars > 0 ? Math.floor(rest / stars) : 0;
  // The cells an equal share cannot place go to the middle star, so outer bands stay matched.
  let spare = stars > 0 ? rest - share * stars : 0;
  const middle = Math.floor((stars - 1) / 2);
  const out: [number, number][] = [];
  let at = 0, star = 0;
  for (const s of sizes) {
    let size = s === '*' ? share : int(s, 'a band size');
    if (s === '*') { if (star === middle) { size += spare; spare = 0; } star++; }
    out.push([at, at + size - 1]);
    at += size;
  }
  return out;
}

const isCorners = (v: unknown): v is { x1: number; y1: number; x2: number; y2: number } =>
  typeof v === 'object' && v !== null && ['x1', 'y1', 'x2', 'y2'].every((k) => typeof (v as Record<string, unknown>)[k] === 'number');

/** A rectangle from its corners, or from anything that names four corners. */
export function R(x1: number | Rect | { x1: number; y1: number; x2: number; y2: number }, y1?: number, x2?: number, y2?: number): Rect {
  if (x1 instanceof Rect) return x1;
  if (isCorners(x1)) return new Rect(x1.x1, x1.y1, x1.x2, x1.y2);
  return new Rect(x1, y1 as number, x2 as number, y2 as number);
}

/** A rectangle and its mirror image within `within`, for a matched pair. */
export function both(r: Rect, axis: Axis, within?: Rect): [Rect, Rect] {
  return [r, r.mirror(axis, within)];
}

/**
 * Where n items of `itemWidth` start along spanStart..spanEnd so the gaps between them and the two
 * end margins are equal, the row its own mirror image. Uneven remainders are noted on the result.
 */
export function spread(spanStart: number, spanEnd: number, n: number, itemWidth = 1): number[] & { note?: string } {
  const lo = Math.min(spanStart, spanEnd), hi = Math.max(spanStart, spanEnd);
  const span = hi - lo + 1, free = span - n * itemWidth;
  if (n < 1 || free < 0) throw new Error(`spread: ${n} items of width ${itemWidth} do not fit in ${span} cells`);
  // The list is as long as the count, and no row of a map holds more items than this.
  if (!(n <= 3 * REACH)) throw new Error(`spread: ${n} items are more than a map holds along one side`);
  const out: number[] & { note?: string } = [];
  for (let i = 0; i < Math.floor(n / 2); i++) {
    const off = Math.floor((free * (i + 1)) / (n + 1)) + i * itemWidth;
    out.push(lo + off, hi - off - itemWidth + 1);
  }
  if (n % 2 === 1) out.push(lo + Math.floor((span - itemWidth) / 2));
  out.sort((a, b) => a - b);
  const notes: string[] = [];
  if (free % (n + 1) !== 0) notes.push(`${free} free cells do not divide into ${n + 1} equal gaps; the row is symmetric, gaps differ by one`);
  if (n % 2 === 1 && (span - itemWidth) % 2 !== 0) notes.push('the middle item sits half a cell left of centre');
  if (notes.length > 0) out.note = notes.join('; ');
  return out;
}

/** The cells an argument names: a rectangle, corners, one cell, a list of cells or of [x,y] pairs. */
export function cellsOf(arg: unknown): Cell[] {
  if (arg instanceof Rect) return arg.cells();
  if (isCorners(arg)) return R(arg).cells();
  if (Array.isArray(arg)) {
    if (arg.length === 2 && typeof arg[0] === 'number' && typeof arg[1] === 'number') return [{ x: arg[0], y: arg[1] }];
    return arg.flatMap((c) => cellsOf(c));
  }
  if (typeof arg === 'object' && arg !== null && typeof (arg as Cell).x === 'number' && typeof (arg as Cell).y === 'number') {
    return [{ x: Math.round((arg as Cell).x), y: Math.round((arg as Cell).y) }];
  }
  throw new Error(`expected a Rect or cells, got ${typeof arg === 'object' ? JSON.stringify(arg) : String(arg)}`);
}

/** The smallest rectangle holding `cells`, or null for none. */
export function boundsOf(cells: readonly Cell[]): Rect | null {
  if (cells.length === 0) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const c of cells) { x1 = Math.min(x1, c.x); y1 = Math.min(y1, c.y); x2 = Math.max(x2, c.x); y2 = Math.max(y2, c.y); }
  return new Rect(x1, y1, x2, y2);
}

/** Whether `cells` are exactly the cells of their bounding rectangle. */
export function isFullRect(cells: readonly Cell[]): boolean {
  const b = boundsOf(cells);
  return b !== null && new Set(cells.map((c) => `${c.x},${c.y}`)).size === b.area && cells.length === b.area;
}
