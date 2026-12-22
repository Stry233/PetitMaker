/*
 * The creatures that can spawn on a player planet (`creature-spawns.json`), with the spawn class each
 * one needs. How a class maps to a planet's layout is a reading in `tools/spawn/`.
 */
import raw from './creature-spawns.json';

/** Where a creature spawns: a water class, the rare pond (any water that passes the shore window), or bug ground. */
export type SpawnClass = 'lake-low' | 'lake-high' | 'river' | 'waterfall' | 'rare-pond' | 'bug-low' | 'bug-high';
export type SpawnSeason = 'spring' | 'summer' | 'autumn' | 'winter';
export type SpawnGalaxy = 'hexia' | 'tafa';

export type BugHabitat = 'trees' | 'shrubs' | 'flowers' | 'crops' | 'open' | 'ore';

export interface SpawnCreature {
  id: string;
  /** English name. */
  name: string;
  kind: 'fish' | 'bug';
  classes: readonly SpawnClass[];
  galaxies: readonly SpawnGalaxy[];
  seasons: readonly SpawnSeason[];
  time: readonly ('day' | 'night')[];
  weather: 'any' | 'rain' | 'snow';
  rarity: 'common' | 'rare' | 'stellar';
  /** What a bug needs: a planted thing, open ground, or a mining node. Fish have none. */
  habitat?: BugHabitat;
}

export const SPAWN_CREATURES: readonly SpawnCreature[] = (raw as { creatures: SpawnCreature[] }).creatures;
export const SPAWN_GALAXIES: readonly SpawnGalaxy[] = ['hexia', 'tafa'];
