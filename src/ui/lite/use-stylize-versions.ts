import type { StylizeVersion, VersionState } from '../../editor/live/stylize-versions';

const state: VersionState = { versions: [], selectedId: null, running: null };
export function useStylizeVersions(): { state: VersionState; selected: StylizeVersion | null } {
  return { state, selected: null };
}
