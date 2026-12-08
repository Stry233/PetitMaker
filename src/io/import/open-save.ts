// The one way a parsed save becomes a map to install: decoded as saved, then cleared under its
// landmarks, what they stood over parked and reported with a plan to set it back. Every load path
// (autosave restore, JSON and share import, `openSave`) goes through it.
import { decodeSave } from '../save/json-codec';
import { parseSave, type ParsedSave } from '../save/parse';
import { applyRelocation, clearUnderLandmarks, type LandmarkClearance } from '../../tools/repair';
import { createDefaultRegistry } from '../../rules';
import { createExecutor } from '../../state/executor';
import type { GridState, MapTemplate } from '../../core/model/types';

interface LoadedSave {
  state: GridState;
  cleared: LandmarkClearance;
  /** Whether the map opens as the save's undo history left it. Once the repair took an object off or
   *  changed a cell, replaying that history would bring back onto the map what the rules refused. */
  historyHolds: boolean;
}

export function loadParsedSave(parsed: ParsedSave): LoadedSave {
  const resized = new Set<string>();
  const state = decodeSave(parsed, resized);
  const cleared = clearUnderLandmarks(state, createDefaultRegistry(), parsed.landmarksAsSaved, resized);
  return { state, cleared, historyHolds: cleared.objects + cleared.cells === 0 };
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
