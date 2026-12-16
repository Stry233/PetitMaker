/**
 * What a walking body meets of the placed objects, read from the models the view draws and not
 * from their footprints. A model's triangles are laid, once, into a grid of columns a fifth of a
 * cell wide in the model's own frame, so one grid serves every turn and place of it. A column
 * holds the height spans the model's faces cross it at; the top of a span is a height a body
 * could stand at. One rule then serves every model: a trunk blocks and a canopy overhead does
 * not, an arch lets through its opening, a fence blocks along its line.
 */

/** A column's width in a model's own units, which are cells at a scale of one. */
export const SHAPE_COLUMN = 0.2;

/** A model's triangles: xyz triples, and the corner indices where the triangles share corners. */
export interface ShapeSource {
  readonly positions: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
}

/** A placed model: its triangles and where it stands, as a column-major 4x4 that keeps it upright
 *  (a turn about the vertical, a scale and a place). */
export interface PlacedShape {
  readonly source: ShapeSource;
  readonly matrix: ArrayLike<number>;
}

interface Grid {
  minX: number; minZ: number; nx: number; nz: number;
  /** Height spans by column, as pairs of low and high in the model's units, joined where they touch. */
  spans: Map<number, number[]>;
}

interface Entry { grid: Grid | null; source: ShapeSource; inverse: number[]; scaleY: number; liftY: number }

const grids = new WeakMap<ShapeSource, Grid>();

/** Cuts a polygon (xyz triples) to one side of an axis plane. */
function cut(poly: number[], axis: 0 | 2, at: number, keepAbove: boolean): number[] {
  const out: number[] = [];
  const n = poly.length / 3;
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    const da = keepAbove ? poly[a + axis]! - at : at - poly[a + axis]!;
    const db = keepAbove ? poly[b + axis]! - at : at - poly[b + axis]!;
    if (da >= 0) out.push(poly[a]!, poly[a + 1]!, poly[a + 2]!);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      out.push(poly[a]! + (poly[b]! - poly[a]!) * t, poly[a + 1]! + (poly[b + 1]! - poly[a + 1]!) * t, poly[a + 2]! + (poly[b + 2]! - poly[a + 2]!) * t);
    }
  }
  return out;
}

function bounds(source: ShapeSource): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } {
  const p = source.positions;
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i + 2 < p.length; i += 3) {
    b.minX = Math.min(b.minX, p[i]!); b.maxX = Math.max(b.maxX, p[i]!);
    b.minY = Math.min(b.minY, p[i + 1]!); b.maxY = Math.max(b.maxY, p[i + 1]!);
    b.minZ = Math.min(b.minZ, p[i + 2]!); b.maxZ = Math.max(b.maxZ, p[i + 2]!);
  }
  return b;
}

function build(source: ShapeSource): Grid {
  const box = bounds(source);
  const minX = Math.floor(box.minX / SHAPE_COLUMN) * SHAPE_COLUMN - SHAPE_COLUMN, minZ = Math.floor(box.minZ / SHAPE_COLUMN) * SHAPE_COLUMN - SHAPE_COLUMN;
  const nx = Math.ceil((box.maxX - minX) / SHAPE_COLUMN) + 2, nz = Math.ceil((box.maxZ - minZ) / SHAPE_COLUMN) + 2;
  const grid: Grid = { minX, minZ, nx, nz, spans: new Map() };
  const { positions: p, index } = source;
  const count = index ? index.length : p.length / 3;
  const corner = (i: number): number => (index ? index[i]! : i) * 3;
  for (let t = 0; t + 2 < count; t += 3) {
    const a = corner(t), b = corner(t + 1), c = corner(t + 2);
    const tri = [p[a]!, p[a + 1]!, p[a + 2]!, p[b]!, p[b + 1]!, p[b + 2]!, p[c]!, p[c + 1]!, p[c + 2]!];
    const i0 = Math.floor((Math.min(tri[0]!, tri[3]!, tri[6]!) - minX) / SHAPE_COLUMN);
    const i1 = Math.floor((Math.max(tri[0]!, tri[3]!, tri[6]!) - minX) / SHAPE_COLUMN);
    for (let i = i0; i <= i1; i++) {
      // The face cut to the strip of columns at `i`, then to each column of the strip: what is
      // left is exactly the part of the face over that column, whatever way the face stands.
      const x0 = minX + i * SHAPE_COLUMN;
      const strip = cut(cut(tri, 0, x0, true), 0, x0 + SHAPE_COLUMN, false);
      if (strip.length < 9) continue;
      let zLow = Infinity, zHigh = -Infinity;
      for (let k = 2; k < strip.length; k += 3) { zLow = Math.min(zLow, strip[k]!); zHigh = Math.max(zHigh, strip[k]!); }
      const j0 = Math.floor((zLow - minZ) / SHAPE_COLUMN), j1 = Math.floor((zHigh - minZ) / SHAPE_COLUMN);
      for (let j = j0; j <= j1; j++) {
        const z0 = minZ + j * SHAPE_COLUMN;
        const part = j0 === j1 ? strip : cut(cut(strip, 2, z0, true), 2, z0 + SHAPE_COLUMN, false);
        if (part.length < 9) continue;
        let lo = Infinity, hi = -Infinity;
        for (let k = 1; k < part.length; k += 3) { lo = Math.min(lo, part[k]!); hi = Math.max(hi, part[k]!); }
        const key = j * nx + i;
        const spans = grid.spans.get(key);
        if (spans) spans.push(lo, hi); else grid.spans.set(key, [lo, hi]);
      }
    }
  }
  // A column's spans that touch are one span.
  for (const [key, raw] of grid.spans) {
    const pairs: [number, number][] = [];
    for (let k = 0; k < raw.length; k += 2) pairs.push([raw[k]!, raw[k + 1]!]);
    pairs.sort((a, b) => a[0] - b[0]);
    const joined: number[] = [];
    for (const [lo, hi] of pairs) {
      if (joined.length && lo <= joined[joined.length - 1]! + 0.02) joined[joined.length - 1] = Math.max(joined[joined.length - 1]!, hi);
      else joined.push(lo, hi);
    }
    grid.spans.set(key, joined);
  }
  return grid;
}

/** The inverse of an upright placement (a turn about the vertical, a scale and a place), as the
 *  six numbers that take a world x and z back into the model's frame. */
function inverseOf(m: ArrayLike<number>): number[] {
  // The x and z columns' ground parts form a 2x2 with the translation beside it.
  const a = m[0]!, b = m[8]!, c = m[2]!, d = m[10]!, tx = m[12]!, tz = m[14]!;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, tx, tz];
}

/** The placed models of one map, found by the cell they stand over; a model's grid is built the
 *  first time a place it covers is asked about. */
export class WalkShapes {
  private readonly byCell = new Map<number, Entry[]>();

  constructor(shapes: Iterable<PlacedShape>) {
    for (const { source, matrix } of shapes) {
      if (source.positions.length < 9) continue;
      const box = bounds(source);
      const entry: Entry = { grid: null, source, inverse: inverseOf(matrix), scaleY: matrix[5]!, liftY: matrix[13]! };
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const lx of [box.minX, box.maxX]) for (const lz of [box.minZ, box.maxZ]) {
        const x = matrix[0]! * lx + matrix[8]! * lz + matrix[12]!, z = matrix[2]! * lx + matrix[10]! * lz + matrix[14]!;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
      for (let z = Math.floor(minZ); z <= Math.floor(maxZ); z++) for (let x = Math.floor(minX); x <= Math.floor(maxX); x++) {
        const key = (z + 2048) * 4096 + (x + 2048);
        const list = this.byCell.get(key);
        if (list) list.push(entry); else this.byCell.set(key, [entry]);
      }
    }
  }

  private each(x: number, z: number, visit: (spans: number[], entry: Entry) => void): void {
    const list = this.byCell.get((Math.floor(z) + 2048) * 4096 + (Math.floor(x) + 2048));
    if (!list) return;
    for (const entry of list) {
      let grid = entry.grid;
      if (!grid) {
        grid = grids.get(entry.source) ?? build(entry.source);
        grids.set(entry.source, grid);
        entry.grid = grid;
      }
      const [ia, ib, ic, id, tx, tz] = entry.inverse as [number, number, number, number, number, number];
      const lx = ia * (x - tx) + ib * (z - tz), lz = ic * (x - tx) + id * (z - tz);
      const i = Math.floor((lx - grid.minX) / SHAPE_COLUMN), j = Math.floor((lz - grid.minZ) / SHAPE_COLUMN);
      if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz) continue;
      const spans = grid.spans.get(j * grid.nx + i);
      if (spans) visit(spans, entry);
    }
  }

  /** Whether anything drawn at world (x, z) stands between world heights `low` and `high`. */
  solidBetween(x: number, z: number, low: number, high: number): boolean {
    let hit = false;
    this.each(x, z, (spans, entry) => {
      for (let s = 0; s < spans.length && !hit; s += 2) {
        if (spans[s]! * entry.scaleY + entry.liftY < high && spans[s + 1]! * entry.scaleY + entry.liftY > low) hit = true;
      }
    });
    return hit;
  }

  /** The top of every span at world (x, z), in world heights: each a height a body could stand at. */
  topsAt(x: number, z: number): number[] {
    const tops: number[] = [];
    this.each(x, z, (spans, entry) => {
      for (let s = 1; s < spans.length; s += 2) tops.push(spans[s]! * entry.scaleY + entry.liftY);
    });
    return tops;
  }

  /** The highest top of anything drawn at world (x, z) that is no higher than `most`, or null. */
  topUnder(x: number, z: number, most: number): number | null {
    let best: number | null = null;
    for (const y of this.topsAt(x, z)) if (y <= most && (best === null || y > best)) best = y;
    return best;
  }
}
