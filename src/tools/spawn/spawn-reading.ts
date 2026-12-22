/**
 * What can spawn on a built planet: the tiles of each spawn class, and which creatures have somewhere to
 * spawn. Season, time and weather only gate when a creature shows, so they are not applied here.
 */
import type { GridState } from '../../core/model/types';
import type { BugReading } from './bug-spots';
import { readMap, type MapMasks } from '../reading/masks';
import { SPAWN_CREATURES, type SpawnClass, type SpawnCreature, type SpawnGalaxy } from '../../config/spawn/creature-spawns';
import { DEFAULT_WATER_PARAMS, WATER_CLASSES, classOfCode, readWater, type WaterParams, type WaterReading } from './water-classes';

export const SPAWN_CLASSES: readonly SpawnClass[] = ['river', 'waterfall', 'lake-low', 'lake-high', 'rare-pond', 'bug-low', 'bug-high'];

export interface SpawnReading {
  /** Tiles per class that can spawn that class (rare-pond counts every fish tile: a rare fish can spawn on any of them). */
  tiles: Record<SpawnClass, number>;
  /** Per tile, a bit set per class that can spawn there, for the picture. */
  mask: Uint8Array;
  W: number;
  H: number;
  masks: MapMasks;
  water: WaterReading;
}

/** Bit of `SPAWN_CLASSES` order in `mask`. */
export const classBit = (c: SpawnClass): number => 1 << SPAWN_CLASSES.indexOf(c);

/** The last reading, so the legend, both views and the window read one edit's water once. */
let last: { params: WaterParams; reading: SpawnReading } | null = null;

const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** What the open map's ground and water can spawn. The result is shared: read it, never write it. */
export function readSpawns(state: GridState, params: WaterParams = DEFAULT_WATER_PARAMS): SpawnReading {
  const masks = readMap(state);
  const was = last?.reading.masks;
  if (last && was && last.params === params && was.W === masks.W
    && same(was.water, masks.water) && same(was.elev, masks.elev) && same(was.land, masks.land)) return last.reading;
  const reading = read(masks, params);
  last = { params, reading };
  return reading;
}

function read(masks: MapMasks, params: WaterParams): SpawnReading {
  const water = readWater(masks, params);
  const { W, H } = masks;
  const tiles = Object.fromEntries(SPAWN_CLASSES.map((c) => [c, 0])) as Record<SpawnClass, number>;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const cls = classOfCode(water.cls[i]!);
    if (cls) {
      if (water.inWindow[i]) {
        tiles[cls]++; tiles['rare-pond']++;
        mask[i] = classBit(cls);
      }
    } else if (masks.land[i] && !masks.water[i]) {
      const c: SpawnClass = masks.elev[i]! <= params.lowMaxLevel ? 'bug-low' : 'bug-high';
      tiles[c]++;
      mask[i] = classBit(c);
    }
  }
  return { tiles, mask, W, H, masks, water };
}

export interface CreatureVerdict {
  creature: SpawnCreature;
  /** The classes it uses that this planet has tiles for. */
  usable: readonly SpawnClass[];
  /** The classes it needs that this planet has no tile for. */
  missing: readonly SpawnClass[];
}

/** Every planet creature of `galaxy`, with the classes this layout can and cannot give it. */
export function creatureVerdicts(reading: SpawnReading, galaxy: SpawnGalaxy, bugs?: BugReading['bands']): CreatureVerdict[] {
  return SPAWN_CREATURES.filter((c) => c.galaxies.includes(galaxy)).map((creature) => {
    // A bug also needs its habitat on that band; a mining node is nothing the planner can place.
    const spot = creature.habitat;
    const has = (k: SpawnClass) => reading.tiles[k] > 0
      && (!bugs || !spot || (spot !== 'ore' && (k === 'bug-low' || k === 'bug-high') && bugs[spot].has(k)));
    return { creature, usable: creature.classes.filter(has), missing: creature.classes.filter((k) => !has(k)) };
  });
}

export { WATER_CLASSES };

/** The fish tag a tile carries (most specific first), or null where fish cannot spawn. */
export function fishTagAt(r: SpawnReading, x: number, y: number): 'waterfall' | 'lake-high' | 'lake-low' | 'river' | null {
  if (x < 0 || y < 0 || x >= r.W || y >= r.H) return null;
  const bits = r.mask[y * r.W + x] ?? 0;
  for (const k of ['waterfall', 'lake-high', 'lake-low', 'river'] as const) if (bits & classBit(k)) return k;
  return null;
}
