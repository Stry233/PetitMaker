/**
 * What a running tour withholds, read off its run and phase alone. Kept apart from the tour slice,
 * which imports the edit slice, so the edit slice can ask these without an import cycle.
 */
import type { TourSlice } from '../slices/tour';

/** Whether a Show me stands: a run is in one of its cards' Show me. */
export function showMeStands(s: Pick<TourSlice, 'tourRunning' | 'tourPhase'>): boolean {
  return s.tourRunning && s.tourPhase.kind === 'show';
}

/** Whether the tips' cards stand, which stand as a window does: a run is on and no Show me's try
 *  stands on the live interface. */
export function tourCardsStand(s: Pick<TourSlice, 'tourRunning' | 'tourPhase'>): boolean {
  return s.tourRunning && !showMeStands(s);
}

/** Whether Notes can be opened: not while a Show me stands, since a note's history is apart from
 *  the map's, which the Show me gives back. Entry refuses on it and every door to Notes shows it. */
export function notesOpenable(s: Pick<TourSlice, 'tourRunning' | 'tourPhase'>): boolean {
  return !showMeStands(s);
}

/** Whether a framed blueprint can be saved: not while a Show me stands, since the library is apart
 *  from what the Show me gives back. The save refuses on it and the save step's Save shows it. */
export function blueprintSavable(s: Pick<TourSlice, 'tourRunning' | 'tourPhase'>): boolean {
  return !showMeStands(s);
}
