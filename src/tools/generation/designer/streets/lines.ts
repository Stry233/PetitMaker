/**
 * Lays the street skeleton: the movement line as the primary trunk, then trunk and branch lines at
 * a seeded spacing, staggered and jogged off the grid, on cells their full stamp can pave.
 */
import { compositionPeak, type CompositionPlan } from '../composition/composition';
import type { MovementLine } from '../composition/movement-line';
import { BRANCH_W, TRUNK_W } from '../types';
import { type Board, paint, skeletonLegal } from './board';
import { type LineSpec, PIECE_MIN, type StreetRun } from './model';
import { lineSpecs, unservedBlockLines } from './line-specs';
import { staggered } from './stagger';

// --- tunables ----------------------------------------------------------------------------------

/**
 * The richness below which the anti-grid does not run at all.
 *
 * The quiet end of the axis is the flat garden town: a thin grid on a plain, with no terraces
 * cutting the planet and nothing else partitioning it. Every street there carries a block's whole
 * frontage, so a stagger costs one — at richness 0, one seed comes back with seven of its thirty street
 * ends stopping in open grass, ground the erosion cannot take back because each stub is the only pavement
 * its block has. A street grid that reads as a lattice is a full-richness failure only.
 */
const ANTI_GRID_FROM = 0.15;
/** The shortest piece of a trunk that is still a spine. Below it the piece is laid as a branch: the
 *  rank hierarchy is about what a street carries, and a fragment carries a block's frontage. */
const TRUNK_MIN_RUN = 20;
/** One stretch of a line the ground allows, before it is known whether the network reaches it. */
interface Piece { spec: LineSpec; from: number; to: number }
/** What every line of one layout reads: its seed, the richness slider, and the crown terrace it leaves whole. */
export interface LineRun { seed: number; richness: number; crown: Uint8Array }

/**
 * The whole street layer, laid hierarchy first. The four trunks are the plaza's cross: lines tangent
 * to its four faces spanning the planet, so the hub ring and the four outward spines the game's
 * guidance asks for are the same four lines, laid in a turning order so each crosses the one before.
 *
 * A line is cut into the maximal pieces its ground allows and every piece is laid; connectivity is
 * settled afterwards by the flights and `dropStranded`, since a piece on the plate above the plaza
 * touches nothing until its flight exists.
 */
export function layStreets(
  board: Board, composition: CompositionPlan, richness: number, seed: number, line?: MovementLine,
): StreetRun[] {
  const out: StreetRun[] = [];
  const run: LineRun = { seed, richness, crown: crownMask(board, composition) };
  for (const spec of lineSpecs(board, composition, richness, seed, line)) {
    layLine(board, spec, run, out);
  }
  // The blocks the grid missed, once it is known which those are.
  for (const spec of unservedBlockLines(board, composition)) {
    layLine(board, spec, run, out);
  }
  return out;
}

/**
 * The planet's top terrace, which the anti-grid leaves whole.
 *
 * The highest plate is where the planet's one set piece stands (`terrain/landmark.ts`) and where the
 * water story's own upper bodies are cut, and both of those need a panel of clear ground at one
 * tier: a staggered street cuts the terrace into pieces none of which is wide enough, and the figure
 * pass comes back with nothing while a pond trimmed to what is left comes back a rectangle the water
 * ledger reads as a tofu lake.
 */
function crownMask(board: Board, composition: CompositionPlan): Uint8Array {
  const top = compositionPeak(composition).tier;
  const mask = new Uint8Array(board.W * board.H);
  if (top <= 0) return mask;
  for (let i = 0; i < mask.length; i++) if (board.tier[i] === top) mask[i] = 1;
  return mask;
}

/** One line, staggered where it meets another street, then cut into the pieces its ground allows and
 *  laid at the width the ground takes. */
function layLine(board: Board, spec: LineSpec, run: LineRun, out: StreetRun[]): void {
  // The primary walk is laid as wide as the ground takes it, stretch by stretch. Its width is the
  // widest pavement on the map, which is what makes it legible as the map's own line; where the
  // terrace it crosses is too narrow for that stamp it steps down to a trunk and then to a branch,
  // exactly as a trunk does against the plaza's ring. Asking the whole leg at one width left the
  // narrow stretches bare — on a terraced planet the walk came back less than half paved, which is a
  // walk with holes in it rather than a walk that narrows.
  //
  // And it never staggers: the walk is the one line a visitor is meant to follow from the plaza to
  // the summit, and a walk that steps sideways at every street it meets is not one line any more.
  if (spec.primary) { layPrimary(board, spec, out); return; }
  if (run.richness < ANTI_GRID_FROM) { layStraight(board, spec, out); return; }
  for (const leg of staggered(board, spec, run, out)) layStraight(board, leg, out);
}

/** One straight stretch of a line: cut into the pieces its ground allows, laid at the width the
 *  ground takes. */
function layStraight(board: Board, spec: LineSpec, out: StreetRun[]): void {
  {
    let pieces = piecesOf(board, spec);
    // A trunk that cannot stand at three stands at two. The four trunks are the plaza's own ring,
    // and the ring is as wide as the composition left it: where the hub's plate keeps only a
    // two-cell verge, a 3-wide stamp fits nowhere along it and the map comes back with no street
    // against the plaza at all, which prunes every other street on the planet for being
    // unreachable. A 2-wide apron is still a street, and the
    // hierarchy is a preference, not a hard rule; what is hard is that no road is 1 wide.
    if (spec.rank === 'trunk' && pieces.length === 0) {
      pieces = piecesOf(board, { ...spec, width: BRANCH_W });
    }
    for (const piece of pieces) {
      // A short piece of a trunk is not a trunk. The plaza's cross is cut into as many pieces as its
      // ground allows, and on a rim or a terraced planet that can be a dozen fragments; a six-cell
      // fragment three cells wide is a stub, not a spine, and a map made of them reads as one rank
      // however many lines were planned. The rank is what the piece can carry, so a fragment is laid
      // at branch width and the hierarchy stays a hierarchy.
      const short = piece.spec.rank === 'trunk' && !piece.spec.primary
        && piece.to - piece.from + 1 < TRUNK_MIN_RUN;
      layPiece(board, short ? { ...piece, spec: { ...piece.spec, rank: 'branch', width: BRANCH_W } } : piece, out);
    }
  }
}

/**
 * The primary walk, laid stretch by stretch at the widest rank each stretch can carry.
 *
 * The gaps a wider stamp could not stand in are offered to the next rank down, so the line is
 * continuous over the terraces: wide where the ground is wide, a trunk where it narrows, a branch
 * where that is all there is. Every stretch is laid once — a gap is only offered to a narrower rank
 * where nothing was laid at a wider one — so the walk is one street rather than several stacked.
 */
function layPrimary(board: Board, spec: LineSpec, out: StreetRun[]): void {
  const along = spec.axis === 'y' ? board.H : board.W;
  const first = Math.max(0, spec.from ?? 0);
  const last = Math.min(along - 1, spec.to ?? along - 1);
  const laid: [number, number][] = [];
  for (const width of [spec.width, TRUNK_W, BRANCH_W]) {
    if (width > spec.width) continue;
    for (const [from, to] of gapsIn(first, last, laid)) {
      for (const piece of piecesOf(board, { ...spec, width, from, to })) {
        layPiece(board, piece, out);
        laid.push([piece.from, piece.to]);
      }
    }
  }
}

/** The stretches of `[first, last]` no piece has taken yet, long enough to be a street. */
function gapsIn(first: number, last: number, taken: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let at = first;
  for (const [from, to] of [...taken].sort((a, b) => a[0] - b[0])) {
    if (from > at) out.push([at, from - 1]);
    at = Math.max(at, to + 1);
  }
  if (at <= last) out.push([at, last]);
  return out.filter(([from, to]) => to - from + 1 >= PIECE_MIN);
}

/** The maximal stretches of one line its ground allows, long enough to be a street. */
function piecesOf(board: Board, spec: LineSpec): Piece[] {
  const along = spec.axis === 'y' ? board.H : board.W;
  const first = Math.max(0, spec.from ?? 0);
  const last = Math.min(along - 1, spec.to ?? along - 1);
  const out: Piece[] = [];
  let start = -1;
  for (let t = first; t <= last + 1; t++) {
    const x = spec.axis === 'y' ? spec.line : t;
    const y = spec.axis === 'y' ? t : spec.line;
    const legal = t <= last && skeletonLegal(board, x, y, spec.width);
    if (legal) { if (start < 0) start = t; continue; }
    if (start >= 0) {
      if (t - start >= PIECE_MIN) out.push({ spec, from: start, to: t - 1 });
      start = -1;
    }
  }
  return out;
}

function layPiece(board: Board, piece: Piece, out: StreetRun[]): void {
  const index = out.length;
  const { spec } = piece;
  out.push({
    rank: spec.rank, axis: spec.axis, line: spec.line, width: spec.width,
    from: piece.from, to: piece.to, ...(spec.primary ? { primary: true } : {}),
  });
  paint(board, out[index]!, index);
}
