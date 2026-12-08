interface ScreenPoint { x: number; y: number }

/** Rasterize the union of projected triangles, then trace only its exterior boundaries. */
export function silhouetteContours(triangles: readonly number[], width: number, height: number): ScreenPoint[][] {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < triangles.length; i += 6) {
    const x0 = triangles[i]!, y0 = triangles[i + 1]!, x1 = triangles[i + 2]!, y1 = triangles[i + 3]!, x2 = triangles[i + 4]!, y2 = triangles[i + 5]!;
    const first = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - .5));
    const last = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2) - .5));
    for (let y = first; y <= last; y++) {
      const scan = y + .5;
      let left = Infinity, right = -Infinity;
      if ((y0 <= scan && y1 > scan) || (y1 <= scan && y0 > scan)) {
        const x = x0 + (x1 - x0) * (scan - y0) / (y1 - y0);
        left = Math.min(left, x); right = Math.max(right, x);
      }
      if ((y1 <= scan && y2 > scan) || (y2 <= scan && y1 > scan)) {
        const x = x1 + (x2 - x1) * (scan - y1) / (y2 - y1);
        left = Math.min(left, x); right = Math.max(right, x);
      }
      if ((y2 <= scan && y0 > scan) || (y0 <= scan && y2 > scan)) {
        const x = x2 + (x0 - x2) * (scan - y2) / (y0 - y2);
        left = Math.min(left, x); right = Math.max(right, x);
      }
      const start = Math.max(0, Math.ceil(left - .5));
      const end = Math.min(width, Math.ceil(right - .5));
      if (end > start) mask.fill(1, y * width + start, y * width + end);
    }
  }
  // Each lattice corner leaves by at most two boundary edges (two only where pixels touch at a
  // diagonal); `order` lists corners as their first edge was found, which fixes where loops start.
  const stride = width + 1;
  const out = new Int32Array(stride * (height + 1) * 2).fill(-1);
  const order: number[] = [];
  const add = (a: number, b: number) => {
    if (out[a * 2]! < 0) { out[a * 2] = b; order.push(a); } else out[a * 2 + 1] = b;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    const a = y * stride + x, b = a + 1, c = b + stride, d = a + stride;
    if (!y || !mask[(y - 1) * width + x]) add(a, b);
    if (x === width - 1 || !mask[y * width + x + 1]) add(b, c);
    if (y === height - 1 || !mask[(y + 1) * width + x]) add(c, d);
    if (!x || !mask[y * width + x - 1]) add(d, a);
  }
  const point = (key: number): ScreenPoint => ({ x: key % stride, y: Math.floor(key / stride) });
  const direction = (a: number, b: number) => b === a + 1 ? 0 : b === a + stride ? 1 : b === a - 1 ? 2 : 3;
  // Right turns keep diagonally touching components on separate boundaries.
  const RANK = [1, 0, 3, 2];
  const contours: ScreenPoint[][] = [];
  for (let next = 0; next < order.length;) {
    const first = order[next]!;
    // A corner with an edge left starts the next loop again, so the cursor moves only past spent ones.
    if (out[first * 2]! < 0) { next++; continue; }
    const loop = [point(first)];
    let at = first, incoming = 0;
    do {
      const p = out[at * 2]!, q = out[at * 2 + 1]!;
      let to = p;
      if (q >= 0) {
        if (RANK[(direction(at, q) - incoming + 4) % 4]! < RANK[(direction(at, p) - incoming + 4) % 4]!) { to = q; out[at * 2 + 1] = p; }
        out[at * 2] = out[at * 2 + 1]!; out[at * 2 + 1] = -1;
      } else out[at * 2] = -1;
      incoming = direction(at, to);
      at = to;
      loop.push(point(at));
    } while (at !== first);
    let area = 0;
    for (let i = 1; i < loop.length; i++) area = area + loop[i - 1]!.x * loop[i]!.y - loop[i]!.x * loop[i - 1]!.y;
    if (area > 0) contours.push(simplify(loop, .45));
  }
  return contours;
}

/** Douglas-Peucker over `points`, keeping both ends. */
function simplify(points: ScreenPoint[], tolerance: number): ScreenPoint[] {
  if (points.length < 3) return points;
  const kept: ScreenPoint[] = [];
  const limit = tolerance * tolerance;
  const span = (lo: number, hi: number): void => {
    const a = points[lo]!, b = points[hi]!;
    const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
    let farthest = -1, distance = limit;
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i]!;
      const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
      const d = (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
      if (d > distance) { distance = d; farthest = i; }
    }
    if (farthest < 0) { kept.push(a); return; }
    span(lo, farthest);
    span(farthest, hi);
  };
  span(0, points.length - 1);
  kept.push(points[points.length - 1]!);
  return kept;
}

/** A contour's dash, in css px: `on` drawn in every `period`. */
export interface ContourDash { on: number; period: number }

/** The move origin's dash. */
export const DASHED_CONTOUR: ContourDash = { on: 9, period: 15 };

/** Triangle ribbons keep line width and dash spacing in CSS pixels on every WebGL renderer; a null
 *  `pattern` draws the contour solid. */
export function contourTriangles(contours: readonly ScreenPoint[][], width = 3, pattern: ContourDash | null = DASHED_CONTOUR): number[] {
  const vertices: number[] = [];
  const radius = width / 2;
  const rimX: number[] = [], rimY: number[] = [];
  for (let i = 0; i <= 8; i++) { rimX.push(Math.cos(i * Math.PI / 4) * radius); rimY.push(Math.sin(i * Math.PI / 4) * radius); }
  const disk = (x: number, y: number) => {
    for (let i = 0; i < 8; i++) vertices.push(x, y, x + rimX[i]!, y + rimY[i]!, x + rimX[i + 1]!, y + rimY[i + 1]!);
  };
  for (const contour of contours) {
    let distance = 0;
    for (let i = 1; i < contour.length; i++) {
      const a = contour[i - 1]!, b = contour[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (!length) continue;
      const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
      const piece = (at: number, end: number) => {
        const x = a.x + ux * at, y = a.y + uy * at, ex = a.x + ux * end, ey = a.y + uy * end;
        const nx = -uy * radius, ny = ux * radius;
        vertices.push(x+nx,y+ny, x-nx,y-ny, ex+nx,ey+ny, x-nx,y-ny, ex-nx,ey-ny, ex+nx,ey+ny);
        disk(x, y); disk(ex, ey);
      };
      if (!pattern) { piece(0, length); continue; }
      const { on, period } = pattern;
      for (let cycle = Math.floor(distance / period); cycle * period < distance + length; cycle++) {
        const at = Math.max(0, cycle * period - distance);
        const end = Math.min(length, cycle * period + on - distance);
        if (end > at) piece(at, end);
      }
      distance += length;
    }
  }
  return vertices;
}

/** The part of a world-space triangle list (x, y, z per vertex, three vertices a triangle) at or
 *  above `floorY`, as a triangle list again: what of a body the ground does not hide. */
export function clipTrianglesAbove(triangles: ArrayLike<number>, floorY: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 8 < triangles.length; i += 9) {
    const poly: [number, number, number][] = [0, 3, 6].map((o) => [triangles[i + o]!, triangles[i + o + 1]!, triangles[i + o + 2]!]);
    const kept: [number, number, number][] = [];
    for (let j = 0; j < 3; j++) {
      const a = poly[j]!, b = poly[(j + 1) % 3]!;
      const inA = a[1] >= floorY, inB = b[1] >= floorY;
      if (inA) kept.push(a);
      if (inA !== inB) {
        const t = (floorY - a[1]) / (b[1] - a[1]);
        kept.push([a[0] + (b[0] - a[0]) * t, floorY, a[2] + (b[2] - a[2]) * t]);
      }
    }
    for (let j = 1; j + 1 < kept.length; j++) out.push(...kept[0]!, ...kept[j]!, ...kept[j + 1]!);
  }
  return out;
}
