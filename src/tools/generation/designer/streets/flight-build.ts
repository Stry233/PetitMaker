/**
 * One ramp flight built at a step and committed to the board: the ramp that fits the climb, the
 * runway it needs clear, and the corridor and margin it reserves or gives back.
 */
import { flatIndex, rectContains, type Rect } from '../../../../core/grid/rect';
import { hash01 } from '../../../../core/base/rng';
import { ROTATIONS } from '../../../../core/model/types';
import { rampOrientation } from '../../../../core/domain/terrain/ramp-span';
import { type Board, alongRect } from './board';
import type { FlightCandidate, RampFlight, RampSpec, RampStyle, StreetRun } from './model';

/** Each tier uses the selected catalog ramp's run, including its high-side half-cell overlap. */
export function buildFlight(
  board: Board, streets: readonly StreetRun[], c: FlightCandidate, styles: readonly RampStyle[], salt: number,
): RampFlight | null {
  const tiers = c.highTier - c.lowTier;
  const fits = styles.filter((s) => s.width <= c.span);
  const item = fits[Math.floor(hash01(salt ^ c.street, c.step) * fits.length)];
  if (!item) return null;
  const { width, run } = item;
  // The corridor is one cell wider than the ramp where the street itself is not: a whole-anchored
  // footprint is read by the trait one cell past its own width (terrain renders half a cell up-left),
  // and every cell the trait reads has to be terrace the sculptor may carve, not somebody's pavement.
  const across = c.across;
  const spread = Math.max(c.span, width + 1);

  const ramps: RampSpec[] = [];
  const landings: { rect: Rect; tier: number }[] = [];
  for (let k = 0; k < tiers; k++) {
    // The high cell of this step, walking down the flight.
    const high = c.step + c.down * run * k;
    const low0 = high + c.down;
    const lowLast = high + c.down * run;
    const highTier = c.highTier - k;
    // The trait reads the high cell plus the whole run below it, so the ground it needs is one cell
    // longer than the footprint.
    const lo = Math.min(high, lowLast), hi = Math.max(high, lowLast);
    if (!clearRunway(board, streets, c, { across, spread }, { lo, hi })) return null;
    ramps.push(rampSpec({ axis: c.axis, down: c.down, across, high, width, run }, item.id, highTier));
    // The last flight of steps lands on the low plate's own surface; every one before it lands on a
    // terrace the sculptor carves.
    if (k < tiers - 1) {
      landings.push({
        rect: alongRect(c.axis, across, spread, Math.min(low0, lowLast), Math.max(low0, lowLast)),
        tier: highTier - 1,
      });
    }
  }
  if (!landsOnTheLowPlate(board, c, { across, spread }, tiers, run)) return null;
  const along = ramps.flatMap((r) => (c.axis === 'y'
    ? [r.footprint.y, r.footprint.y + r.footprint.h - 1]
    : [r.footprint.x, r.footprint.x + r.footprint.w - 1]));
  return {
    street: c.street, entry: c.entry, axis: c.axis, highTier: c.highTier, lowTier: c.lowTier,
    corridor: alongRect(c.axis, across, spread, Math.min(...along), Math.max(...along)),
    ramps, landings,
  };
}

/** Does the bottom of the flight stand on the low plate's own surface? Every ramp above the last one
 *  lands on a terrace the sculptor carves, but the last one has nothing under it to carve: its run
 *  has to be the plate the street continues on, or the flight ends in mid-air. */
function landsOnTheLowPlate(
  board: Board, c: FlightCandidate, band: { across: number; spread: number }, tiers: number, run: number,
): boolean {
  const { across, spread } = band;
  const last = c.step + c.down * run * (tiers - 1);
  const rect = alongRect(
    c.axis, across, spread,
    Math.min(last + c.down, last + c.down * run), Math.max(last + c.down, last + c.down * run),
  );
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (x < 0 || y < 0 || x >= board.W || y >= board.H) return false;
      if (board.tier[flatIndex(x, y, board.W)] !== c.lowTier) return false;
    }
  }
  return true;
}

/** One ramp, positioned and rotated the way the heightDrop trait resolves the cliff it stands at. */
function rampSpec(
  { axis, down, across, high, width, run }: {
    /** The axis the flight runs along, and which way along it the ground falls. */
    axis: 'x' | 'y'; down: 1 | -1;
    /** The flight's first cell across the axis and its high cell along it. */
    across: number; high: number;
    width: number; run: number;
  },
  catalogId: string, elevation: number,
): RampSpec {
  // Descending as the along-coordinate grows puts the high end at the span's start.
  const rotation = ROTATIONS.find((r) => {
    const o = rampOrientation(r);
    return o.spanAxis === axis && o.highAtStart === (down === 1);
  })!;
  const startAlong = rampOrientation(rotation).highAtStart ? high : high - run;
  const position = axis === 'y' ? { x: across, y: startAlong } : { x: startAlong, y: across };
  const footprint = axis === 'y'
    ? { x: across, y: startAlong, w: width, h: run }
    : { x: startAlong, y: across, w: run, h: width };
  return { catalogId, position, rotation, elevation, footprint };
}

/**
 * Whether the ground the flight needs is there to take.
 *
 * The tiers under it are the sculptor's to carve, so what is read here is the planet, the plaza and
 * what other flights already claimed — plus one thing the geometry cannot fix afterwards: pavement
 * belonging to a street on another line. A flight crossing one of those would put a ramp on a road,
 * and erasing the road instead would leave a hole in the middle of a street. Such a candidate is
 * refused and the district it would have served waits for another street's flight.
 */
function clearRunway(
  board: Board, streets: readonly StreetRun[], c: FlightCandidate,
  band: { across: number; spread: number }, span: { lo: number; hi: number },
): boolean {
  const { across, spread } = band;
  const { lo, hi } = span;
  const rect = alongRect(c.axis, across, spread, lo, hi);
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (x < 0 || y < 0 || x >= board.W || y >= board.H) return false;
      const i = flatIndex(x, y, board.W);
      if (!board.land[i] || board.reserved[i] || rectContains(board.hubArea, x, y)) return false;
      // A flight belongs to the two plates it joins. Where a third one crosses the runway higher
      // than the flight's own top or lower than its foot, the terrace the sculptor would have to
      // carve is not between the two surfaces the ramps run on.
      const t = board.tier[i]!;
      if (t < c.lowTier || t > c.highTier) return false;
      const owner = board.owner[i]!;
      if (!board.paved[i] || owner < 0) continue;
      // An entry flight cuts the street it climbs off, and only that one. An inline flight takes
      // back its own line's pavement and no other: a flight crossing a foreign street would put a
      // ramp on a road, and erasing the road instead would leave a hole in the middle of it.
      if (c.entry) { if (owner !== c.street) return false; continue; }
      const other = streets[owner]!;
      if (other.axis !== c.axis || other.line !== c.line) return false;
    }
  }
  return true;
}

/**
 * Clears the pavement out of a flight's corridor and reserves it, so nothing paves it later.
 *
 * The clearing is by cell and not by stamp: a stamp is a `w x w` square, so erasing the skeleton
 * positions the corridor covers would take one more cell of the street beyond it — and that cell is
 * exactly where the street has to resume for the flight to carry anything.
 */
export function commitFlight(board: Board, flight: RampFlight): void {
  const r = flight.corridor;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if (x < 0 || y < 0 || x >= board.W || y >= board.H) continue;
      const i = flatIndex(x, y, board.W);
      board.paved[i] = 0; board.owner[i] = -1; board.rankAt[i] = 0;
      board.reserved[i] = 1; board.stopAt[i] = 1;
    }
  }
  reserveMargin(board, flight);
}

/**
 * The corridor's dual-grid margin: the row above it and the column left of it.
 *
 * A coating at (x, y) is validated over (x, y), (x+1, y), (x, y+1) and the corner between them, so
 * pavement one cell north or west of the corridor is judged on ground the flight is about to carve
 * into a landing. Where that ground will not come out at the pavement's own tier, the cell is
 * reserved as well: the settling pass then splits the street around it, instead of the pipeline
 * laying a road the rules refuse. Ground that keeps its tier — the ramp's own high cells, the run
 * that lands on the low plate — is left alone, which is what keeps a street running up to a flight.
 */
function reserveMargin(board: Board, flight: RampFlight): void {
  const r = flight.corridor;
  const tierAtCell = (x: number, y: number): number => {
    for (const landing of flight.landings) {
      if (rectContains(landing.rect, x, y)) return landing.tier;
    }
    return board.tier[flatIndex(x, y, board.W)]!;
  };
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if (x < 1 || y < 1 || x >= board.W || y >= board.H) continue;
      const level = tierAtCell(x, y);
      for (const [dx, dy] of [[-1, 0], [0, -1], [-1, -1]] as const) {
        const mx = x + dx, my = y + dy;
        if (rectContains(r, mx, my)) continue;
        const m = flatIndex(mx, my, board.W);
        if (board.tier[m] === level) continue;
        board.paved[m] = 0; board.owner[m] = -1; board.rankAt[m] = 0;
        board.reserved[m] = 1;
      }
    }
  }
}

export function freeCorridor(board: Board, flight: RampFlight): void {
  const r = flight.corridor;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if (x < 0 || y < 0 || x >= board.W || y >= board.H) continue;
      const i = flatIndex(x, y, board.W);
      board.reserved[i] = 0; board.stopAt[i] = 0;
    }
  }
}
