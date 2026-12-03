/** The build-menu items are placed by hand, and Planet lays them only as furniture sets. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { defaultConfig } from '../../../tools/generation/recipe';
import { freshPage, furnitureSets, generate, isFurniture, lampsOffKerb, maze, unmirrored } from './_generation';

describe('a generated map', () => {
  spec('GEN-24', 'holds no build-menu item when a maze built it', async () => {
    freshPage();
    const w = world();
    expect((await generate(w, maze(9))).placed).toBeGreaterThan(0);
    expect([...w.state.objects.values()].filter(isFurniture).map((o) => o.catalogId)).toEqual([]);
  });

  spec('GEN-24', 'holds build-menu items from Planet only as whole mirrored places and street lamps, at the richest dressing', async () => {
    freshPage();
    const w = world();
    expect((await generate(w, defaultConfig('designed', { seed: 7, richness: 1 }))).placed).toBeGreaterThan(0);
    const sets = furnitureSets(w.state);
    expect(sets.length).toBeGreaterThan(0);
    expect(unmirrored(sets).map((g) => g.map((o) => o.catalogId))).toEqual([]);
    expect(lampsOffKerb(w.state)).toEqual([]);
  });
});
