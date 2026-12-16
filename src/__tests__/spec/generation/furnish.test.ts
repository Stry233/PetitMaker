/** Planet furnishes the places it designs with build-menu pieces: each place stands whole and
 *  mirrored, houses have furniture beside them, benches line the main roads, lamps stand on the
 *  kerbs, nothing stands on a crossing's ends, furniture keeps to its share of every region's load,
 *  and the same seed lays the same places. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { CHUNK_LOAD_LIMIT } from '../../../core/game/profile';
import { chunkShares, placedLoad } from '../../../state/map/map-stats';
import { defaultConfig } from '../../../tools/generation/recipe';
import { MAP_LIST } from '../../../config/maps/index';
import { benchesFacingStreet, doorsCutOff, freshPage, furnitureOnCrossingEnds, furnitureSets, generate, housesWithYards, isFurniture, lampsOffKerb, mapValue, ruleFindings, unmirrored } from './_generation';

const furnished = (seed: number) => defaultConfig('designed', { seed, richness: 0.6 });

describe('a furnished planet', () => {
  for (const template of MAP_LIST) {
    spec('GEN-25', `lays whole mirrored places, yards and kerbside lamps that obey every map rule on ${template.id}`, async () => {
      for (const seed of [4, 8]) {
        freshPage();
        const w = world(template.id);
        await generate(w, furnished(seed));
        const sets = furnitureSets(w.state);
        expect(sets.filter((g) => g.length >= 8).length, `${template.id}/${seed} places`).toBeGreaterThan(5);
        expect(ruleFindings(w), `${template.id}/${seed}`).toEqual([]);
        expect(unmirrored(sets).map((g) => g.map((o) => `${o.catalogId}@${o.position.x},${o.position.y}`)), `${template.id}/${seed}`).toEqual([]);
        expect(lampsOffKerb(w.state), `${template.id}/${seed}`).toEqual([]);
        expect(furnitureOnCrossingEnds(w.state), `${template.id}/${seed}`).toEqual([]);
        const yards = housesWithYards(w.state);
        expect(yards.furnished, `${template.id}/${seed} houses with a yard of ${yards.houses}`).toBeGreaterThanOrEqual(yards.houses / 2);
      }
    });
  }

  spec('GEN-25', 'leaves every house door on the road network, on both planets', async () => {
    for (const template of MAP_LIST) {
      for (const seed of [7, 11, 23]) {
        freshPage();
        const w = world(template.id);
        await generate(w, furnished(seed));
        expect(doorsCutOff(w.state), `${template.id}/${seed}`).toEqual([]);
      }
    }
  });

  spec('GEN-30', 'lines the main roads and the plaza with benches facing the street, on both planets', async () => {
    for (const template of MAP_LIST) {
      freshPage();
      const w = world(template.id);
      await generate(w, furnished(4));
      expect(benchesFacingStreet(w.state).length, template.id).toBeGreaterThanOrEqual(16);
      expect(lampsOffKerb(w.state), template.id).toEqual([]);
    }
  });

  spec('GEN-25', 'keeps furniture to its share of every region\'s load', async () => {
    freshPage();
    const w = world();
    await generate(w, defaultConfig('designed', { seed: 5, richness: 1 }));
    const load = new Map<string, number>();
    for (const o of w.state.objects.values()) {
      if (!isFurniture(o)) continue;
      for (const { key, share } of chunkShares(o, w.state.template)) load.set(key, (load.get(key) ?? 0) + placedLoad(o) * share);
    }
    expect(load.size).toBeGreaterThan(0);
    for (const [key, value] of load) expect(value, key).toBeLessThanOrEqual(0.3 * CHUNK_LOAD_LIMIT + 1e-6);
  });

  spec('GEN-25', 'lays the same sets for the same seed', async () => {
    freshPage();
    const a = world();
    await generate(a, furnished(8));
    freshPage();
    const b = world();
    await generate(b, furnished(8));
    expect(mapValue(b.state)).toBe(mapValue(a.state));
  });
});
