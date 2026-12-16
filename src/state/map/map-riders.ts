/**
 * What the map's history carries beside its cells and objects: the generation standing on the map
 * and its placed blueprint groups. Every executor `state/executor.ts` builds carries both, so a
 * scratch map's steps record them as the live map's do.
 */
import type { HistoryRider } from '../../core/commands/history-riders';
import { groupsAfterEdit, mapGroups, writeGroups, type PlacedGroup } from '../../core/model/placed-group';
import type { GenerationMark, GridState } from '../../core/model/types';

/** The map's generation: its recipe and its scope, each absent when the map has none. */
export const GENERATION_RIDER: HistoryRider<GenerationMark> = {
  key: 'generation',
  read: (state: GridState) => ({
    ...(state.generation ? { record: state.generation } : {}),
    ...(state.generationScope ? { scope: state.generationScope } : {}),
  }),
  write: (state: GridState, mark: GenerationMark) => {
    if (mark.record) state.generation = mark.record;
    else delete state.generation;
    if (mark.scope) state.generationScope = mark.scope;
    else delete state.generationScope;
  },
};

/** The map's placed groups; a member a command changed leaves its group in that command's step. */
export const GROUPS_RIDER: HistoryRider<readonly PlacedGroup[]> = {
  key: 'groups',
  read: mapGroups,
  write: writeGroups,
  afterEdit: (state, objects, cells) => groupsAfterEdit(state, objects, cells) ?? undefined,
};

export const MAP_RIDERS: readonly HistoryRider[] = [GENERATION_RIDER, GROUPS_RIDER] as readonly HistoryRider[];
