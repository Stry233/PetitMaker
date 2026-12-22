/*
 * The colour each spawn tag is shown in, by the Creature Spawning window and by the map's fish overlay,
 * so the two agree. The waterfall is near white, as falling water reads; the rare pond is gold, the
 * colour of the shining rare fish.
 */
import type { SpawnClass } from './creature-spawns';

export const SPAWN_TINT: Record<SpawnClass, string> = {
  river: '#3E8EDE',
  waterfall: '#EAF6FF',
  'lake-low': '#2BB3A3',
  'lake-high': '#A58BDB',
  'rare-pond': '#F2B705',
  'bug-low': '#7FBF5A',
  'bug-high': '#B7A24A',
};
