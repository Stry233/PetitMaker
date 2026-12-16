/**
 * Where the street lines stand before any is laid: the branch lines at their varied spacing, each
 * nudged onto ground it can run on, and the lines that serve blocks no street reached.
 */
import { flatIndex } from '../../../../core/grid/rect';
import { mix, hash01 } from '../../../../core/base/rng';
import { lerpClamped } from '../../../../core/base/math';
import type { CompositionPlan } from '../composition/composition';
import { LINE_W, type MovementLine } from '../composition/movement-line';
import { BRANCH_W, TRUNK_W } from '../types';
import { cutDistricts } from './blocks';
import { type Board, skeletonLegal, stampOf } from './board';
import { type District, ENTRY_MIN_CELLS, type LineSpec, PIECE_MIN } from './model';

/** Branch-street centre spacing. Flat maps use a denser grid; terraces provide extra partitions. */
const SPACING = { low: 20, high: 24 } as const;
/** How far a single gap may stand from the nominal spacing, as a share of it. A ruled grid is the
 *  thing the eye reads first and likes least, and a planet has a wide block-size spread at one
 *  pavement share (a garden town's median block is half its mean), so the gaps vary widely. */
const SPACING_SPREAD = 0.45;
/** How much each gap grows over the one inside it. The blocks by the plaza are the town's and the
 *  ones at the rim are its fields, which is the game's own centre-to-rim gradient read as block size, and it is what
 *  gives a map its spread of block areas at one pavement share. */
const SPACING_GROWTH = 0.26;
/** How far a line may be nudged off its nominal coordinate to find ground it can actually run on. */
const OFFSET_SEARCH = 4;

/** Weight on hugging a plate edge when a nudge is chosen: a street laid along the natural block edge
 *  is where a street belongs, and the alternative, a street a cell or two inside the edge, leaves a
 *  sliver of terrace nobody can compose on. */
const HUG_BONUS = 0.2;

/** How far inside a block's own foot the street that serves it stands. Two cells: where the foot is a
 *  terrace step the rim cell before it can never be paved (the coating's window reads the step), so
 *  the stamp starts on the first cell that can be. */
const BLOCK_LINE_INSET = 2;
/** How many legs of the walk are laid at the full primary width before it steps down to a trunk. */
const LINE_WIDE_LEGS = 1;

/** The lines a map wants: the movement line first, then the plaza's trunks, then branches outward
 *  from the hub. The walk is laid before anything else so it takes the ground it wants and the rest
 *  of the network composes around it. */
export function lineSpecs(
  board: Board, composition: CompositionPlan, richness: number, seed: number, line?: MovementLine,
): LineSpec[] {
  const p = board.hubArea;
  const o = (TRUNK_W - 1) >> 1;
  // West, north, east, south: a turning order, so every trunk crosses the one laid before it at a
  // corner of the plaza's ring.
  const trunks: LineSpec[] = [
    { rank: 'trunk', axis: 'y', line: p.x - TRUNK_W + o, width: TRUNK_W },
    { rank: 'trunk', axis: 'x', line: p.y - TRUNK_W + o, width: TRUNK_W },
    { rank: 'trunk', axis: 'y', line: p.x + p.w + o, width: TRUNK_W },
    { rank: 'trunk', axis: 'x', line: p.y + p.h + o, width: TRUNK_W },
  ];
  const spacing = lerpClamped(SPACING.low, SPACING.high, richness);
  const branches: LineSpec[] = [];
  for (const axis of ['y', 'x'] as const) {
    const span = axis === 'y' ? board.W : board.H;
    const lo = axis === 'y' ? p.x - TRUNK_W + o : p.y - TRUNK_W + o;
    const hi = axis === 'y' ? p.x + p.w + o : p.y + p.h + o;
    // Each gap is drawn separately, so the blocks come out unequal. An exactly ruled grid reads as
    // graph paper and gives every block the same area; a town wants a wide block-size spread at one
    // pavement share, and unequal gaps are where that spread comes from. The draw is positional, not off the rng stream, so a line's
    // spacing does not move when an earlier line's search does.
    for (const side of [-1, 1] as const) {
      let at = side < 0 ? lo : hi;
      for (let k = 1; ; k++) {
        const grown = spacing * (1 + SPACING_GROWTH * (k - 1));
        at += side * Math.round(grown * lerpClamped(1 - SPACING_SPREAD, 1 + SPACING_SPREAD, hash01(mix(seed, axis === 'y' ? 1 : 2), side * k)));
        if (at < 0 || at >= span) break;
        branches.push({ rank: 'branch', axis, line: at, width: BRANCH_W });
      }
    }
  }
  // Nearest the hub first, so a branch meets the network the trunks already laid.
  const hubOf = (s: LineSpec): number => Math.abs(s.line - (s.axis === 'y' ? board.hub.x : board.hub.y));
  branches.sort((a, b) => hubOf(a) - hubOf(b) || (a.axis < b.axis ? -1 : 1) || a.line - b.line);
  // The walk is widest where it leaves the plaza. An approach reads 4 to 6 cells against a 3-wide
  // trunk, which is what a street does as it nears the centre; a 4-wide line all the way to the coast
  // would put three quarters of the map's pavement at trunk width.
  const primary: LineSpec[] = (line?.segments ?? []).map((seg, k) => ({
    rank: 'trunk', axis: seg.axis, line: seg.line, width: k < LINE_WIDE_LEGS ? LINE_W : TRUNK_W,
    primary: true, from: seg.from, to: seg.to,
  }));
  return [
    ...primary, ...trunks,
    ...branches.map((s) => ({ ...s, line: bestOffset(board, s, composition, seed) })),
  ];
}

/**
 * A street along every block the grid left unserved, raised or flat. A full-planet line meeting a
 * terrace across its short side lays a piece shorter than a street, which is dropped and leaves the
 * terrace bare; a coast, the plaza ring or the settling's pruning leave unserved blocks on flat
 * planets too. There is no tier test, so the quiet end of the richness axis lays more of these,
 * which sets the paved-share and district-count ceilings.
 *
 * Each unserved block is offered a line down its own long axis, bounded to its extent, asked for
 * after the grid so it never paves what the grid serves; from there it is a branch like any other.
 */
export function unservedBlockLines(board: Board, composition: CompositionPlan): LineSpec[] {
  const out: LineSpec[] = [];
  for (const block of cutDistricts(board, composition)) {
    if (block.served || block.cells.length < ENTRY_MIN_CELLS) continue;
    const r = block.rect;
    if (Math.min(r.w, r.h) < BLOCK_LINE_INSET + BRANCH_W || Math.max(r.w, r.h) < PIECE_MIN) continue;
    // Along the foot of the block, not down its middle: that is where a terraced planet's roads run,
    // it leaves the block one straight frontage rather than two half-blocks, and where the
    // block is a terrace it is the side a flight can climb to — the low ground the ramps run down is
    // on the outside of it. On flat ground either side is a foot and the reading picks one.
    const axis: 'x' | 'y' = r.w >= r.h ? 'x' : 'y';
    const low = lowerSide(board, block, axis);
    const line = axis === 'x'
      ? (low > 0 ? r.y + r.h - 1 - BLOCK_LINE_INSET : r.y + BLOCK_LINE_INSET)
      : (low > 0 ? r.x + r.w - 1 - BLOCK_LINE_INSET : r.x + BLOCK_LINE_INSET);
    out.push({
      rank: 'branch', axis, line, width: BRANCH_W,
      from: axis === 'x' ? r.x : r.y,
      to: (axis === 'x' ? r.x + r.w : r.y + r.h) - 1,
    });
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Which side of the block the ground falls away on, across `axis`: +1 for the high-coordinate side,
 * -1 for the low one.
 *
 * That side is the terrace's foot — the side a flight can climb to, since the low ground the ramps
 * run down lies outside it, and the side a terraced planet's roads run along.
 */
function lowerSide(board: Board, block: District, axis: 'x' | 'y'): 1 | -1 {
  const r = block.rect;
  let ahead = 0, behind = 0;
  for (const i of block.cells) {
    const x = i % board.W, y = (i / board.W) | 0;
    const near = axis === 'x'
      ? [{ x, y: r.y + r.h }, { x, y: r.y - 1 }] as const
      : [{ x: r.x + r.w, y }, { x: r.x - 1, y }] as const;
    for (const [k, p] of near.entries()) {
      if (p.x < 0 || p.y < 0 || p.x >= board.W || p.y >= board.H) continue;
      const j = flatIndex(p.x, p.y, board.W);
      if (!board.land[j] || board.tier[j]! >= block.tier) continue;
      if (k === 0) ahead++; else behind++;
    }
  }
  return ahead >= behind ? 1 : -1;
}

/**
 * Where a branch line actually sits: the nudge within `OFFSET_SEARCH` of its nominal coordinate that
 * gives the line the most ground it can run on, with a bonus for standing right against a plate edge.
 *
 * The nudge is what makes streets follow the plates rather than cut across them at random: a line
 * lying on a step is unpavable along its whole length (the flat trait reads the step), and a line one
 * cell inside a plate's edge strands the sliver between the two. So the search answers with the line
 * beside the edge wherever there is one nearby, and with open ground otherwise.
 */
function bestOffset(board: Board, spec: LineSpec, composition: CompositionPlan, seed: number): number {
  const span = spec.axis === 'y' ? board.W : board.H;
  let best = spec.line, bestScore = -1;
  // A seeded order over the offsets, so two maps with the same planet do not nudge identically where
  // the ground scores the same.
  const offsets = Array.from({ length: 2 * OFFSET_SEARCH + 1 }, (_, k) => k - OFFSET_SEARCH)
    .sort((a, b) => Math.abs(a) - Math.abs(b) || (hash01(seed ^ spec.line, a) < hash01(seed ^ spec.line, b) ? -1 : 1));
  for (const d of offsets) {
    const line = spec.line + d;
    if (line < 0 || line >= span) continue;
    let length = 0, hugs = 0;
    const along = spec.axis === 'y' ? board.H : board.W;
    for (let t = 0; t < along; t++) {
      const x = spec.axis === 'y' ? line : t;
      const y = spec.axis === 'y' ? t : line;
      if (skeletonLegal(board, x, y, spec.width)) length++;
      if (hugsPlateEdge(board, composition, x, y, spec)) hugs++;
    }
    const score = length + HUG_BONUS * hugs;
    if (score > bestScore) { bestScore = score; best = line; }
  }
  return best;
}

/** Does the street's stamp stand right against a plate edge at this point along the line? Read one
 *  cell either side of the stamp, across the street. */
function hugsPlateEdge(board: Board, composition: CompositionPlan, x: number, y: number, spec: LineSpec): boolean {
  const s = stampOf(x, y, spec.width);
  const here = flatIndex(x, y, board.W);
  if (!board.land[here]) return false;
  const plate = composition.plateOf[here]!;
  if (plate < 0) return false;
  const probes = spec.axis === 'y'
    ? [{ x: s.x - 1, y }, { x: s.x + s.w, y }]
    : [{ x, y: s.y - 1 }, { x, y: s.y + s.h }];
  for (const p of probes) {
    if (p.x < 0 || p.y < 0 || p.x >= board.W || p.y >= board.H) continue;
    const other = composition.plateOf[flatIndex(p.x, p.y, board.W)]!;
    if (other >= 0 && other !== plate) return true;
  }
  return false;
}
