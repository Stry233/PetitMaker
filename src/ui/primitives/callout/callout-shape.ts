/**
 * The arrowed bubble's one outline and its one edge rule. A bubble and its arrow are a single closed
 * path, so a fill, a stroke or a shadow runs round the arrow without a seam. The arrow is a curved
 * shoulder: concave fillets leave the edge tangent to it and meet at a round tip.
 *
 * The edge rule, in order: the arrow's whole base stands on the straight part of its edge, `ARROW_KEEP`
 * clear of the corners, and the bubble moves to make that true (`placeOnEdge`); the window margin wins
 * over that; where the margin held the bubble, the base stays at the end of the straight part and the
 * tip leans toward the anchor by at most `LEAN` of the half base (`arrowFoot`), short of standing over
 * a foot, where the near flank would turn vertical. Lengths are in one unit per call.
 */

/** An arrow's size: half its base along the edge, and how far its tip stands out from the edge. */
export interface CalloutArrow { half: number; depth: number }

/** The direction the arrow points, which names the edge it stands on. */
export type CalloutSide = 'up' | 'down' | 'left' | 'right';

/** The full-size arrow; a small bubble draws it at a share (`calloutArrow`). */
const ARROW: CalloutArrow = { half: 15, depth: 10 };

/** The clear edge kept between an arrow's base and the start of a corner's curve. */
const ARROW_KEEP = 2;

/** The tip's round cap and the furthest the tip leans, as shares of the half base. */
const TIP_RADIUS = 0.35;
const LEAN = 0.3;

/** The furthest the arrow's tip leans along its edge, either way. */
export function maxLean(arrow: CalloutArrow): number {
  return arrow.half * LEAN;
}

/** The arrow at `scale` of its full size. */
export function calloutArrow(scale = 1): CalloutArrow {
  return { half: ARROW.half * scale, depth: ARROW.depth * scale };
}

/** The least distance from either end of an edge to the arrow's base centre, for corners of radius `radius`. */
export function arrowInset(radius: number, arrow: CalloutArrow): number {
  return radius + arrow.half + ARROW_KEEP;
}

/**
 * Where a bubble of `size` starts along one axis so its arrow can point at `target`: as near `start`
 * (its own aligned place) as keeps `target` at least `inset` from both ends, then held inside
 * `[min, max]`, which wins. A bubble wider than the room starts at `min`.
 */
export function placeOnEdge({ target, start, size, inset, min, max }: {
  target: number; start: number; size: number; inset: number; min: number; max: number;
}): number {
  const lo = Math.min(inset, size / 2);
  const kept = Math.max(target - (size - lo), Math.min(target - lo, start));
  return Math.max(min, Math.min(max - size, kept));
}

/**
 * The arrow's base centre and its tip's lean along an edge `length` long whose corners have radius
 * `radius`, aiming at `at` from the edge's start: the base stays on the straight part, and the tip
 * leans toward `at` by at most `maxLean`. An edge too short for the base centres it.
 */
export function arrowFoot(length: number, radius: number, arrow: CalloutArrow, at: number): { base: number; lean: number } {
  const lo = Math.min(arrowInset(radius, arrow), length / 2);
  const base = Math.max(lo, Math.min(length - lo, at));
  const most = maxLean(arrow);
  return { base, lean: Math.max(-most, Math.min(most, at - base)) };
}

type Point = [number, number];
/** A segment; an arc's radius is the corners' unless it carries its own. */
interface Segment { t: 'M' | 'L' | 'C' | 'A'; p: Point[]; r?: number }

/**
 * A rounded rectangle `w` by `h` with the arrow on its bottom edge, base centred at `bx` and tip
 * leaning by `lean`, walked clockwise (y grows outward from the edge). The tip is a round cap of a
 * fixed radius whose far point stands `depth` out from the edge; each flank is one cubic from its foot,
 * leaving the edge along the edge's own direction there (a concave shoulder, on a corner's curve too),
 * to the cap, which it meets tangent. A lean moves only the cap, so both flanks stay sloped curves.
 */
function bottomArrowBubble(w: number, h: number, r: number, foot: { bx: number; lean: number; arrow: CalloutArrow }): Segment[] {
  const { bx, lean, arrow: { half: W, depth: d } } = foot;
  const rt = TIP_RADIUS * W;
  const centre: Point = [bx + lean, h + d - rt];
  // A point of the bottom edge at `x`, and the edge's direction there as it is walked (leftward).
  const along = (x: number): { at: Point; dir: Point } => {
    const c = x > w - r ? w - r : x < r ? r : null;
    if (c === null || r === 0) return { at: [x, h], dir: [-1, 0] };
    const dx = Math.max(-r, Math.min(r, x - c)), dy = Math.sqrt(Math.max(0, r * r - dx * dx));
    return { at: [c + dx, h - r + dy], dir: [-dy / r, dx / r] };
  };
  // A flank from the foot on side `s` (1 right, -1 left) to the cap: it meets the cap at the angle
  // `a` from the edge, steeper than the straight line from foot to cap, as a shoulder leaves it flat.
  const flank = (x: number, s: 1 | -1) => {
    const { at: f, dir } = along(x);
    const chord = Math.atan2(centre[1] - f[1], Math.abs(centre[0] - f[0]));
    const a = Math.max(0.55, Math.min(1, chord * 1.6));
    const q: Point = [centre[0] + s * rt * Math.sin(a), centre[1] + rt * Math.cos(a)];
    // The flank's direction at the cap, walked from the foot toward the tip.
    const u: Point = [-s * Math.cos(a), Math.sin(a)];
    const span = Math.hypot(q[0] - f[0], q[1] - f[1]);
    const inward: Point = s === 1 ? dir : [-dir[0], -dir[1]];
    // The shoulder's handle stays inside the room between foot and cap, so a near flank never stands upright.
    const lead = Math.min(0.45 * span, 0.6 * Math.abs(q[0] - f[0]));
    return { f, q, u, inward, lead, span };
  };
  const right = flank(bx + W, 1), left = flank(bx - W, -1);
  const out: Segment[] = [
    { t: 'M', p: [[r, 0]] }, { t: 'L', p: [[w - r, 0]] }, { t: 'A', p: [[w, r]] }, { t: 'L', p: [[w, h - r]] },
  ];
  if (bx + W > w - r) out.push({ t: 'A', p: [right.f] });
  else out.push({ t: 'A', p: [[w - r, h]] }, { t: 'L', p: [right.f] });
  const cap = 0.35;
  out.push({ t: 'C', p: [
    [right.f[0] + right.inward[0] * right.lead, right.f[1] + right.inward[1] * right.lead],
    [right.q[0] - right.u[0] * right.span * cap, right.q[1] - right.u[1] * right.span * cap], right.q] });
  out.push({ t: 'A', p: [left.q], r: rt });
  // The left flank is walked from the cap back to its foot.
  out.push({ t: 'C', p: [
    [left.q[0] - left.u[0] * left.span * cap, left.q[1] - left.u[1] * left.span * cap],
    [left.f[0] + left.inward[0] * left.lead, left.f[1] + left.inward[1] * left.lead], left.f] });
  if (bx - W < r) out.push({ t: 'A', p: [[0, h - r]] });
  else out.push({ t: 'L', p: [[r, h]] }, { t: 'A', p: [[0, h - r]] });
  out.push({ t: 'L', p: [[0, r]] }, { t: 'A', p: [[r, 0]] });
  return out;
}

function toPath(segs: Segment[], r: number, at: (p: Point) => Point, mirrored: boolean): string {
  const f = (n: number) => String(Math.round(n * 100) / 100);
  return `${segs.map((s) => {
    const pts = s.p.map(at);
    if (s.t === 'A') return `A${f(s.r ?? r)} ${f(s.r ?? r)} 0 0 ${mirrored ? 0 : 1} ${f(pts[0]![0])} ${f(pts[0]![1])}`;
    return s.t + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(' ');
  }).join(' ')} Z`;
}

/**
 * The SVG path of a `w` by `h` bubble with corner `radius` and its arrow on the `side` edge, the
 * base centred `base` from the edge's start (its left end, or its top end on a side edge) and the
 * tip leaning `lean` along the edge, drawn in the box `inset` in from every side (half a stroke's width).
 */
export function calloutPath({ w, h, radius, side, base, lean, arrow, inset = 0 }: {
  w: number; h: number; radius: number; side: CalloutSide; base: number; lean: number; arrow: CalloutArrow; inset?: number;
}): string {
  const iw = Math.max(0, w - 2 * inset), ih = Math.max(0, h - 2 * inset);
  const r = Math.max(0, Math.min(radius - inset, iw / 2, ih / 2));
  const b = base - inset;
  const shift = ([x, y]: Point): Point => [x + inset, y + inset];
  if (side === 'down') return toPath(bottomArrowBubble(iw, ih, r, { bx: b, lean, arrow }), r, shift, false);
  if (side === 'up') return toPath(bottomArrowBubble(iw, ih, r, { bx: b, lean, arrow }), r, ([x, y]) => shift([x, ih - y]), true);
  // A side edge is built as the bottom edge of the bubble turned a quarter, then turned back.
  const turned = bottomArrowBubble(ih, iw, r, { bx: ih - b, lean: -lean, arrow });
  if (side === 'right') return toPath(turned, r, ([x, y]) => shift([y, ih - x]), false);
  return toPath(turned, r, ([x, y]) => shift([iw - y, ih - x]), true);
}
