/** What a planet session's canvas holds, read from the map and the session: its ground frame, whether
 *  leaving loses work, what a scanned planet still asks to be checked, and which objects turn there. */
import { groundZone } from '../../core/game/zones';
import { hasTrait } from '../../core/model/catalog/traits';
import { landmarkObjects } from '../../core/model/planet/landmarks';
import { groundFrame, type PlanetFrame } from '../../core/model/planet/planet';
import type { GridState, PlacedObject } from '../../core/model/types';
import { getCatalogItem } from '../catalog/catalog';
import type { PlanetSession } from '../slices/planet-session';

/** The whole chunks the canvas's ground and landmarks cover, or null when it has no ground. */
export function sessionFrame(state: GridState): PlanetFrame | null {
  return groundFrame(state.cells.map((row) => row.map(groundZone)), landmarkObjects(state));
}

/** Whether the canvas holds any ground (grass or beach); the planet has none to save until it does. */
export function sessionHasGround(state: GridState | null): boolean {
  return !!state && sessionFrame(state) !== null;
}

/** Whether leaving `session` would lose work: an edit (an undo depth above 0), or a planet the
 *  session opened that is not saved yet (one read from a scan), which Back must not throw away unasked. */
export function sessionHasEdits(session: PlanetSession | null, historyDepth: number): boolean {
  return historyDepth > 0 || !!session?.review;
}

/** The landmarks a scan left `session` to place that the canvas `state` still lacks. */
export function pendingLandmarks(session: PlanetSession | null, state: GridState | null): string[] {
  return (session?.review?.unplaced ?? []).filter((id) => !state?.objects.has(id));
}

/** How many things a scanned planet still asks the person to check: its cells, its inferred landmark
 *  and each landmark still to place, counted as one each; 0 for a planet no scan read. */
export function reviewOpenCount(session: PlanetSession | null, state: GridState | null): number {
  const review = session?.review;
  return review ? review.cells.length + (review.landmark ? 1 : 0) + pendingLandmarks(session, state).length : 0;
}

/**
 * Whether `obj` turns through the session's footprint turn: a planet session is open, the object is
 * unlocked and its item declares `footprintTurn`. The one test every rotate entry point asks.
 */
export function turnsInSession(obj: PlacedObject | null | undefined, inSession: boolean): boolean {
  if (!obj || !inSession || obj.locked) return false;
  const item = getCatalogItem(obj.catalogId);
  return !!item && hasTrait(item, 'footprintTurn');
}
