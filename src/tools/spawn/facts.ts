/** What a surface reads from the spawn reading: the readings and their vocabulary, none of its workings. */
export { DEFAULT_WATER_PARAMS, type WaterParams, type WaterClass } from './water-classes';
export {
  SPAWN_CLASSES, classBit, creatureVerdicts, fishTagAt, readSpawns,
  type CreatureVerdict, type SpawnReading,
} from './spawn-reading';
export { FISH_PER_LOCATION, RIVER_LAYERS, countFish, type FishCounts } from './fish-count';
export { bugTagsFor, readBugSpots, type BugReading, type BugSpot } from './bug-spots';
