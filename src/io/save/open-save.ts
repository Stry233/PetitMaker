// The one way a parsed save becomes a map to install: decoded as saved, then cleared under its
// landmarks, what they stood over parked and reported with a plan to set it back. Every load path
// (autosave restore, JSON and share import, `openSave`) goes through it.
import { decodeSave, type DecodeTally } from './json-codec';
import { parseSave, type ParsedSave } from './parse';
import { applyRelocation, clearUnderLandmarks, type LandmarkClearance } from '../../tools/repair';
import { createDefaultRegistry } from '../../rules';
import { createExecutor } from '../../state/executor';
import type { GridState, MapTemplate } from '../../core/model/types';

export interface LoadedSave {
  state: GridState;
  cleared: LandmarkClearance;
  /** Whether the map opens as the save's undo history left it. Once the repair took an object off,
   *  changed a cell or fitted a road tile's cut, or the decode read a repeated object once, replaying
   *  that history would bring back onto the map what the rules refused. */
  historyHolds: boolean;
  /** Objects of items this build does not know, left out of the map. */
  unknownItems: number;
}

export function loadParsedSave(parsed: ParsedSave): LoadedSave {
  const resized = new Set<string>();
  const tally: DecodeTally = { unknownItems: 0, repeated: 0 };
  const state = decodeSave(parsed, resized, tally);
  const cleared = clearUnderLandmarks(state, createDefaultRegistry(), parsed.landmarksAsSaved, resized);
  return { state, cleared, historyHolds: cleared.objects + cleared.cells + cleared.cuts + tally.repeated === 0, unknownItems: tally.unknownItems };
}

/** A save's JSON opened for callers that install the map without going through an import surface,
 *  repaired as the automatic repair does: its plan landed on the detached map. */
export function openSave(json: string, template: MapTemplate): GridState {
  const { state, cleared } = loadParsedSave(parseSave(JSON.parse(json), { template }));
  if (cleared.report) {
    const rules = createDefaultRegistry();
    applyRelocation(createExecutor(state, rules), state, cleared.report.plan);
  }
  return state;
}
