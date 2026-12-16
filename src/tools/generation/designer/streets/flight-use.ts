/**
 * Which street a built flight carries after the pruning, and whether it still has the pavement it was
 * built for.
 */
import { flatIndex, rectContains } from '../../../../core/grid/rect';
import { type Board, firstPaved, lastPaved, stampOf } from './board';
import type { RampFlight, StreetRun } from './model';

/** The street an entry flight climbs off: whichever run's pavement stands against the foot of its
 *  corridor. -1 where the pruning took that street back, which retires the flight with it. */
function runCutBy(board: Board, flight: RampFlight): number {
  const r = flight.corridor;
  for (let y = r.y - 1; y <= r.y + r.h; y++) {
    for (let x = r.x - 1; x <= r.x + r.w; x++) {
      if (x < 0 || y < 0 || x >= board.W || y >= board.H || rectContains(r, x, y)) continue;
      const i = flatIndex(x, y, board.W);
      if (board.paved[i] && board.owner[i]! >= 0) return board.owner[i]!;
    }
  }
  return -1;
}

/** The run the flight carries, after the pruning renumbered them: the street on the flight's own
 *  line whose pavement runs up to the corridor. -1 where none survived. */
export function streetOfFlight(board: Board, runs: readonly StreetRun[], flight: RampFlight): number {
  if (flight.entry) return runCutBy(board, flight);
  const r = flight.corridor;
  const lo = (flight.axis === 'y' ? r.y : r.x) - 1;
  const hi = flight.axis === 'y' ? r.y + r.h : r.x + r.w;
  const line = flight.axis === 'y' ? r.x : r.y;
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index]!;
    if (run.axis !== flight.axis) continue;
    const s = stampOf(
      run.axis === 'y' ? run.line : run.from, run.axis === 'y' ? run.from : run.line, run.width,
    );
    const across = run.axis === 'y' ? s.x : s.y;
    if (across !== line) continue;
    if (lastPaved(run) === lo || firstPaved(run) === hi) return index;
  }
  return -1;
}

/** Does the flight still have the street it was built for: pavement at both ends of an inline one,
 *  and pavement anywhere against an entry, whose corridor runs across the street it climbs off (so
 *  what is left of that street stands beside the corridor, not beyond its ends). */
export function flightIsUsed(board: Board, flight: RampFlight): boolean {
  const r = flight.corridor;
  let low = false, high = false;
  // An inline flight's street may stop a cell short of the corridor, where the corridor's dual-grid
  // margin (`reserveMargin`) holds the cell beside it; the ramps' dilated footprint still joins the
  // two (`reachable`), so pavement two cells out along the climb still arrives.
  const [ay, ax] = flight.entry ? [1, 1] : flight.axis === 'y' ? [2, 1] : [1, 2];
  for (let y = r.y - ay; y <= r.y + r.h + ay - 1; y++) {
    for (let x = r.x - ax; x <= r.x + r.w + ax - 1; x++) {
      if (x < 0 || y < 0 || x >= board.W || y >= board.H) continue;
      if (rectContains(r, x, y) || !board.paved[flatIndex(x, y, board.W)]) continue;
      if (flight.entry) return true;
      const along = flight.axis === 'y' ? y : x;
      if (along < (flight.axis === 'y' ? r.y : r.x)) low = true;
      else if (along >= (flight.axis === 'y' ? r.y + r.h : r.x + r.w)) high = true;
    }
  }
  return low && high;
}
