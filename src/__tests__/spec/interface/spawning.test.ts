/** Creature spawning: the water tiles fish use and how many at once, the spots bugs use, what the
 *  list says can spawn, and the two overlays' switches. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world, type SpecWorld } from '../_world';
import { bugSwitches, BUG_TAGS } from '../../../state/display/bug-overlay';
import { bugTagsFor, countFish, creatureVerdicts, fishTagAt, readBugSpots, readSpawns } from '../../../tools/spawn';

/** A square pond of `side` cells at layer 1, and the tag of each of its tiles that has one. */
function pond(side: number): { w: SpecWorld; tags: string[] } {
  const w = world();
  const at = w.openGround(side, side, 4);
  expect(w.stroke(rect(at, side, side), TerrainType.Water, 0).refusedBy).toEqual([]);
  const reading = readSpawns(w.state);
  const tags = rect(at, side, side).map((c) => fishTagAt(reading, c.x, c.y)).filter((t) => t !== null);
  return { w, tags };
}

/** Whether the Kabuto Beetle, a tree bug, and the Yeti Isopod, an ore bug, have somewhere to spawn. */
function canSpawn(w: SpecWorld): { tree: boolean; ore: boolean } {
  const verdicts = creatureVerdicts(readSpawns(w.state), 'hexia', readBugSpots(w.state).bands);
  const usable = (id: string) => verdicts.find((v) => v.creature.id === id)!.usable.length > 0;
  return { tree: usable('44052'), ore: usable('44128') };
}

describe('fish', () => {
  spec('UI-NEW-FISH-TILES', 'a three by three pond holds one fish tile and a two by two pond none', () => {
    expect(pond(3).tags).toEqual(['river']);
    expect(pond(2).tags).toEqual([]);
  });

  spec('UI-NEW-FISH-CLASSES', 'water with a six by six block is a lake and smaller water is a river', () => {
    expect(new Set(pond(5).tags)).toEqual(new Set(['river']));
    expect(new Set(pond(6).tags)).toEqual(new Set(['lake-low']));
  });

  spec('UI-NEW-FISH-COUNT', 'shadows stand at least three tiles apart', () => {
    expect(countFish(readSpawns(pond(5).w.state)).river).toBe(1);
    expect(countFish(readSpawns(pond(6).w.state))['lake-low']).toBe(4);
  });
});

describe('bugs', () => {
  spec('UI-NEW-BUG-SPOTS', 'a planted tree, shrub and flower are one spot each', () => {
    const w = world();
    const at = w.openGround(9, 3);
    for (const [item, dx] of [['tree-apple', 1], ['shrub', 4], ['flower-rose', 7]] as const) {
      expect(w.place(item, at.x + dx, at.y + 1).refusedBy).toEqual([]);
    }
    expect(readBugSpots(w.state).counts).toMatchObject({ trees: 1, shrubs: 1, flowers: 1, crops: 0 });
  });

  spec('UI-NEW-BUG-SPOTS', 'a planted crop is one spot and takes its ground away', () => {
    const w = world();
    const at = w.openGround(5, 5);
    const before = readBugSpots(w.state).counts;
    expect(w.place('crop-tomato', at.x + 1, at.y + 1).refusedBy).toEqual([]);
    const after = readBugSpots(w.state).counts;
    expect(after.crops).toBe(before.crops + 1);
    expect(after.open).toBeLessThan(before.open);
  });

  spec('UI-NEW-BUG-SPOTS', 'a dirt path and wild grass keep the ground open and another path takes it away', () => {
    const w = world();
    const at = w.openGround(9, 3);
    const open = () => readBugSpots(w.state).counts.open;
    const bare = open();
    w.place('path-rustic-dirt', at.x + 1, at.y + 1);
    w.place('decoration-wildgrass', at.x + 4, at.y + 1);
    expect(open()).toBe(bare);
    expect(w.place('path-cobblestone', at.x + 7, at.y + 1).refusedBy).toEqual([]);
    expect(open()).toBe(bare - 1);
  });

  spec('UI-NEW-SPAWN-LIST', 'a tree bug needs a tree on the map and an ore bug can never spawn', () => {
    const w = world();
    const at = w.openGround(3, 3);
    expect(canSpawn(w)).toEqual({ tree: false, ore: false });
    w.place('tree-apple', at.x + 1, at.y + 1);
    expect(canSpawn(w)).toEqual({ tree: true, ore: false });
  });
});

describe('the overlay switches', () => {
  spec('UI-NEW-SPAWN-OVERLAY', 'the last location off closes the overlay and opening it then shows them all', () => {
    let o = bugSwitches.initial;
    for (const tag of BUG_TAGS) o = bugSwitches.withTag(o, tag, false);
    expect(o.on).toBe(false);
    expect(bugSwitches.withMaster(o, true)).toEqual({ on: true, tags: bugSwitches.initial.tags });
    expect(bugTagsFor('tafa')).not.toContain('shrubs');
  });
});
