/**
 * A long street laid staggered: stepped across at bounded intervals so four-way crossings become
 * paired T-junctions, except where the step has no ground, crosses the crown or breaks the hub's ring.
 */
import { flatIndex } from '../../../../core/grid/rect';
import { mix, hash01 } from '../../../../core/base/rng';
import { lerpClamped } from '../../../../core/base/math';
import { type Board, skeletonLegal, stampOf } from './board';
import type { LineSpec, StreetRun } from './model';
import type { LineRun } from './lines';

/**
 * Stagger long streets at bounded intervals, replacing four-way crossings with paired T-junctions
 * and capping uninterrupted runs. Quiet flat maps stagger less often because each street supplies
 * more district frontage.
 */
const LONG_RUN_SHARE = 0.55;
const STAGGER_EVERY = { low: 70, high: 50 } as const;
/** How far across a street steps when it staggers. Wide enough that the two T-junctions read as two
 *  (the junction reading gathers a meeting within about four cells of itself into one node), narrow
 *  enough that the step does not walk the street into its own neighbour. */
const JOG_MIN = 6;
const JOG_MAX = 10;
/** The shortest stretch of a jogged street worth stepping across for: under this the stagger buys a
 *  fragment rather than a street, and the line runs on straight instead. How far ahead that stretch
 *  is judged over: a street of the same axis standing beyond the next stagger says nothing about
 *  whether this step is clear. */
const JOG_MIN_RUN = 12;
const JOG_LOOK = 50;
/** How far along a refused bend is tried again. One street's width plus a little: far enough that
 *  the ground under the step is different ground, short enough that the line does not reach the
 *  coast before it finds any. */
const BEND_RETRY = 6;
/** How close to the plaza the anti-grid rule stops applying: inside this the streets are the hub's
 *  own ring, and the ring has to close. */
const RING_KEEP = 12;

/**
 * One line broken into the legs a staggered street walks. Every stretch over a street of the other
 * axis is a crossing it could stagger at: it staggers once it has run `STAGGER_EVERY` cells since the
 * last step and must past `LONG_RUN_SHARE` of the planet. Consecutive legs overlap the crossing
 * street, so the pair reads as two T-junctions rather than one four-way.
 *
 * It runs on straight unless the far side can carry a street (`JOG_MIN_RUN`), the new coordinate does
 * not walk into a parallel street, and the crossing street is paved across the step (`bridges`). The
 * jog's size and side are positional (`hash01`), so an earlier line's ground never moves them.
 */
export function staggered(board: Board, spec: LineSpec, run: LineRun, laid: readonly StreetRun[]): LineSpec[] {
  const { seed, richness, crown } = run;
  const along = spec.axis === 'y' ? board.H : board.W;
  const first = Math.max(0, spec.from ?? 0);
  const last = Math.min(along - 1, spec.to ?? along - 1);
  // Rounded, because it is added to a coordinate. A fractional bend point indexes the board between
  // cells, every lookup there reads undefined, and the bend is refused every time it is offered — it
  // was a silent no-op on every line whose planet extent was not a multiple of the share.
  const longRun = Math.round(LONG_RUN_SHARE * (spec.axis === 'y' ? board.extent.h : board.extent.w));
  const every = lerpClamped(STAGGER_EVERY.low, STAGGER_EVERY.high, richness);
  const legs: LineSpec[] = [];
  let from = first, line = spec.line, at = first, postpone = 0;
  // The crossings are found as the walk reaches them rather than all at once: a stagger moves the
  // line, and what the line meets after one is not what the original coordinate would have met.
  for (;;) {
    const cross = nextCrossing(board, { ...spec, line }, laid, at, last);
    const bendAt = from + longRun + postpone;
    if (cross && cross.a <= bendAt) {
      at = cross.b + 1;
      // Past the long-run bound the stagger is no longer a preference: a street that has crossed
      // more than `LONG_RUN_SHARE` of the planet in one line is the lattice, whatever the interval says.
      const due = cross.a - from >= every || cross.b - from > longRun;
      if (!due || nearHub(board, spec.axis, line, cross.a) || keepsRing(board, spec.axis, line, cross.a)) continue;
      if (onCrown(board, crown, spec.axis, line, cross.a)) continue;
      const jog = jogFor(board, { ...spec, line }, laid, seed, { from: cross.a, last });
      if (jog === 0) continue;
      // And the crossing street has to carry the step. The two legs of a stagger are joined by the
      // street they meet at and by nothing else, so where that street's own pavement does not reach
      // from one leg's coordinate to the other's — a short piece, a stretch its ground cut — the far
      // leg is born orphaned and the settling prunes it. What is left is a network with a street
      // missing rather than a Z, which is what a map reading under-served is made of. The bend path
      // has always asked this of its own link (`linkable`); this asks it of the crossing.
      if (!bridges(board, spec.axis, line, line + jog, cross)) continue;
      legs.push({ ...spec, line, from, to: cross.b });
      from = cross.a;
      line += jog;
      postpone = 0;
      continue;
    }
    // The street is due a turn and nothing crosses it (the bent road, the fourth junction form). The
    // two legs are joined by a short link across the step, so the bend is one walk with a corner in
    // it rather than two streets that happen to be near each other.
    //
    // A refused bend is postponed, not abandoned. Giving up on the line the first time its ground,
    // its hub ring or its crown said no let the rest of it run straight to the coast, which is the
    // planet-spanning street this whole operator exists to remove. The point of the turn walks on instead, and a
    // crossing that appears before the new one is taken in its place.
    if (bendAt >= last) break;
    if (nearHub(board, spec.axis, line, bendAt) || keepsRing(board, spec.axis, line, bendAt) || onCrown(board, crown, spec.axis, line, bendAt)) {
      postpone += BEND_RETRY;
      continue;
    }
    const jog = jogFor(board, { ...spec, line }, laid, seed, { from: bendAt, last });
    // And the link's own ground has to carry it, whole. A bend whose link the ground refuses leaves
    // two legs that never meet: the near one is a street ending in open grass and the far one is
    // pavement the plaza reaches by some other route or not at all.
    if (jog === 0 || !linkable(board, spec, line, line + jog, bendAt)) {
      postpone += BEND_RETRY;
      continue;
    }
    legs.push({ ...spec, line, from, to: bendAt });
    // The link runs between the two legs' own coordinates and no further: `stampOf` already spreads
    // a skeleton position over the street's width, so a link carried past the far leg is a stub
    // beyond the junction — pavement with one neighbour, which is what the tip-cell ledger counts.
    legs.push({
      ...spec, axis: spec.axis === 'y' ? 'x' : 'y', line: bendAt,
      from: Math.min(line, line + jog), to: Math.max(line, line + jog),
    });
    from = bendAt;
    line += jog;
    at = bendAt + 1;
    postpone = 0;
  }
  legs.push({ ...spec, line, from, to: last });
  return legs;
}

/** Whether a point on a line stands on the planet's top terrace. */
function onCrown(board: Board, crown: Uint8Array, axis: 'x' | 'y', line: number, at: number): boolean {
  const x = axis === 'y' ? line : at;
  const y = axis === 'y' ? at : line;
  if (x < 0 || y < 0 || x >= board.W || y >= board.H) return false;
  return crown[flatIndex(x, y, board.W)] === 1;
}

/** Whether the street a stagger meets at is paved right across the step, from one leg's coordinate
 *  to the other's, somewhere inside the crossing's own stretch. */
function bridges(
  board: Board, axis: 'x' | 'y', from: number, to: number, cross: { a: number; b: number },
): boolean {
  for (let u = Math.min(from, to); u <= Math.max(from, to); u++) {
    let paved = false;
    for (let t = cross.a; t <= cross.b && !paved; t++) {
      const x = axis === 'y' ? u : t;
      const y = axis === 'y' ? t : u;
      if (x < 0 || y < 0 || x >= board.W || y >= board.H) continue;
      if (board.paved[flatIndex(x, y, board.W)]) paved = true;
    }
    if (!paved) return false;
  }
  return true;
}

/** Whether the short link across a bend can be laid along its whole span. */
function linkable(board: Board, spec: LineSpec, from: number, to: number, at: number): boolean {
  const axis = spec.axis === 'y' ? 'x' : 'y';
  for (let t = Math.min(from, to); t <= Math.max(from, to); t++) {
    const x = axis === 'y' ? at : t;
    const y = axis === 'y' ? t : at;
    if (!skeletonLegal(board, x, y, spec.width)) return false;
  }
  return true;
}

/**
 * Whether a point on a line stands close enough to the plaza that the street through it is the hub's
 * own ring.
 *
 * The four trunks are tangent to the plaza's four faces and meet at its corners, so the ring asked for
 * around the hub and the four spines of the centre-to-rim gradient are the same four lines. A ring that steps aside at
 * its own corner does not close: one seed comes back with a third of its pavement gone, every street
 * beyond the broken corner pruned for being unreachable from a plaza no street touched. So the anti-grid
 * rule starts outside the hub.
 */
function nearHub(board: Board, axis: 'x' | 'y', line: number, at: number): boolean {
  const x = axis === 'y' ? line : at;
  const y = axis === 'y' ? at : line;
  const p = board.hubArea;
  const dx = Math.max(p.x - x, 0, x - (p.x + p.w - 1));
  const dy = Math.max(p.y - y, 0, y - (p.y + p.h - 1));
  return Math.max(dx, dy) <= RING_KEEP;
}

/**
 * Whether a line that runs alongside the plaza has yet to pass it at `at`: it lies within the ring's
 * reach of the plaza across its own axis, and the plaza's far end along it is still ahead.
 *
 * A stagger moves the whole rest of the line, so one taken on the way toward the plaza carries the
 * leg that should run past the plaza's face somewhere else: across the plaza, where the ground holds
 * no street, or a terrace away, and the ring it was one side of never closes. Whether a crossing
 * falls before the plaza or not is a matter of a cell or two, so `nearHub` alone made the hub's
 * network flip between whole and pruned away as the plaza moved by one cell. The line keeps its
 * coordinate until it is past the plaza; from there on it staggers as any other line does.
 */
function keepsRing(board: Board, axis: 'x' | 'y', line: number, at: number): boolean {
  const p = board.hubArea;
  const [lo, hi] = axis === 'y' ? [p.x, p.x + p.w - 1] : [p.y, p.y + p.h - 1];
  const across = Math.max(lo - line, 0, line - hi);
  const end = axis === 'y' ? p.y + p.h - 1 : p.x + p.w - 1;
  return across <= RING_KEEP && at <= end + RING_KEEP;
}

/** The next stretch along the line, at or after `at`, where it lies over a street running the other
 *  way. */
function nextCrossing(
  board: Board, spec: LineSpec, laid: readonly StreetRun[], at: number, last: number,
): { a: number; b: number } | null {
  let start = -1;
  for (let t = at; t <= last; t++) {
    if (crossesAt(board, spec, laid, t)) { if (start < 0) start = t; continue; }
    if (start >= 0) return { a: start, b: t - 1 };
  }
  return start >= 0 ? { a: start, b: last } : null;
}

/** Whether the line's stamp at `t` stands on pavement laid by a street of the other axis. */
function crossesAt(board: Board, spec: LineSpec, laid: readonly StreetRun[], t: number): boolean {
  const x = spec.axis === 'y' ? spec.line : t;
  const y = spec.axis === 'y' ? t : spec.line;
  const s = stampOf(x, y, spec.width);
  for (let cy = s.y; cy < s.y + s.h; cy++) {
    for (let cx = s.x; cx < s.x + s.w; cx++) {
      if (cx < 0 || cy < 0 || cx >= board.W || cy >= board.H) continue;
      const owner = board.owner[flatIndex(cx, cy, board.W)]!;
      if (owner >= 0 && laid[owner]!.axis !== spec.axis) return true;
    }
  }
  return false;
}

/** How far across the line steps at this crossing, or 0 where the far side cannot carry it: the
 *  ground has to hold a street worth having, and the new coordinate has to be clear of a street
 *  already running the same way. */
function jogFor(
  board: Board, spec: LineSpec, laid: readonly StreetRun[], seed: number, at: { from: number; last: number },
): number {
  const { from, last } = at;
  const span = spec.axis === 'y' ? board.W : board.H;
  const roll = hash01(mix(seed, mix(spec.line, from)), 0x5bf0);
  const drawn = JOG_MIN + Math.floor(roll * (JOG_MAX - JOG_MIN + 1));
  const signs = hash01(mix(seed, from), spec.line) < 0.5 ? [-1, 1] : [1, -1];
  // The size is negotiable, the step is not. The draw picks how far across the line would like to
  // step; where that lands on ground the street cannot run on, a shorter step is still a step, and
  // the alternative is the line running on to the coast as a planet-spanning street.
  const tries: { size: number; sign: number }[] = [];
  for (let size = drawn; size >= JOG_MIN; size--) for (const sign of signs) tries.push({ size, sign });
  for (const { size, sign } of tries) {
    const line = spec.line + sign * size;
    if (line < 0 || line >= span) continue;
    // Judged over the stretch the stepped-across leg will actually occupy, not the whole rest of the
    // line: a street of the same axis standing anywhere beyond the next stagger says nothing about
    // whether this step is clear, and reading to the end refused nearly every step there was.
    const until = Math.min(last, from + JOG_LOOK);
    let legal = 0, parallel = false;
    for (let t = from; t <= until && !parallel; t++) {
      const x = spec.axis === 'y' ? line : t;
      const y = spec.axis === 'y' ? t : line;
      const s = stampOf(x, y, spec.width);
      for (let cy = s.y; cy < s.y + s.h && !parallel; cy++) {
        for (let cx = s.x; cx < s.x + s.w; cx++) {
          if (cx < 0 || cy < 0 || cx >= board.W || cy >= board.H) continue;
          const owner = board.owner[flatIndex(cx, cy, board.W)]!;
          if (owner >= 0 && laid[owner]!.axis === spec.axis) { parallel = true; break; }
        }
      }
      if (skeletonLegal(board, x, y, spec.width)) legal++;
    }
    if (!parallel && legal >= JOG_MIN_RUN) return sign * size;
  }
  return 0;
}
