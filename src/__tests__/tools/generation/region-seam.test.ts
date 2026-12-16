/**
 * A region run over ground the outside leans on: a mountain's 3x3 base or an elevated pond's cap can
 * stand inside the region, and clearing it would leave the outside illegal and revert the whole run.
 * `terrain-plan/seam.ts` gives that ground back before the commit, so the run lands while the map
 * around it stays untouched and legal.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { getCell } from '../../../core/model/grid-model';
import { templateLandmarkObjects } from '../../../core/model/planet/landmarks';
import { isBuildableZone } from '../../../core/game/zones';
import { createGridState } from '../../../core/model/planet/template';
import type { GridState, MacroCoord, MapTemplate, PlacedObject } from '../../../core/model/types';
import { defaultConfig, type GenerateConfig, type Stencil } from '../../../tools/generation/recipe';
import { __resetCandidateCache, generateCandidate } from '../../../tools/generation/run/candidates';
import { clearGenerated, generateMap } from '../../../editor/operations/generate';
import type { EditContext } from '../../../core/commands/edit-context';
import { makeExecutor } from '../../_support/map-state';

function realState(): GridState {
  const template = JSON.parse(readFileSync('src/config/maps/hexia.json', 'utf8')) as MapTemplate;
  const objects = new Map<string, PlacedObject>();
  const plaza = (templateLandmarkObjects(template)[0] ?? null);
  if (plaza) objects.set(plaza.id, plaza);
  return { template, cells: createGridState(template).cells, objects, objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
}

function ctxOf(state: GridState): EditContext {
  const executor = makeExecutor(state);
  return { state, executor, registry: executor.getRegistry() };
}

/** A map-sized picture of diagonal tone bands, so the colour read puts a range of tiers, tall mass
 *  included, on both sides of any region boundary. */
function bandStencil(w: number, h: number): Stencil {
  const coverage = new Uint8Array(w * h).fill(255);
  const color = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = Math.floor((((x * 0.7 + y * 0.3) / 6) % 8)) * 32;
      color[y * w + x] = (v << 16) | (v << 8) | v;
    }
  }
  return { width: w, height: h, coverage, color };
}

function pictureRecipe(state: GridState): GenerateConfig {
  const { width, height } = state.template;
  return defaultConfig('stencil', { maxElevation: 8, seed: 1, stencilPlan: {
      read: 'color', origin: { x: 0, y: 0 }, stencil: bandStencil(width, height), water: 'none',
    } });
}

/** The buildable cells of a square centred on (cx, cy). */
function square(state: GridState, cx: number, cy: number, half: number): MacroCoord[] {
  const out: MacroCoord[] = [];
  for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) {
    const c = getCell(state.cells, x, y);
    if (c && isBuildableZone(c.zone)) out.push({ x, y });
  }
  return out;
}

/** Every cell's terrain as one string, over the cells a predicate picks. */
function terrainOf(state: GridState, pick: (x: number, y: number) => boolean): string {
  const parts: string[] = [];
  for (let y = 0; y < state.template.height; y++) {
    for (let x = 0; x < state.template.width; x++) {
      if (!pick(x, y)) continue;
      const t = getCell(state.cells, x, y)?.terrain;
      parts.push(t ? `${t.type}:${t.elevation}` : '-');
    }
  }
  return parts.join('|');
}

const centreRegion = (state: GridState, half: number): MacroCoord[] =>
  square(state, Math.floor(state.template.width / 2), Math.floor(state.template.height / 2), half);

describe('a region run over ground the outside leans on', () => {
  it('lands its planet instead of reverting, and leaves the map around it alone', async () => {
    __resetCandidateCache();
    const state = realState();
    const ctx = ctxOf(state);
    await generateMap(ctx, { config: pictureRecipe(state), region: null });

    const region = centreRegion(state, 14);
    const inside = new Set(region.map((c) => `${c.x},${c.y}`));
    const before = {
      in: terrainOf(state, (x, y) => inside.has(`${x},${y}`)),
      out: terrainOf(state, (x, y) => !inside.has(`${x},${y}`)),
    };

    const outcome = await generateMap(ctx, {
      config: defaultConfig('designed', { maxElevation: 8, richness: 0.7, seed: 42, region }),
      region,
    });

    expect(outcome.violations).toEqual([]);
    expect(outcome.placed).toBeGreaterThan(0);
    expect(terrainOf(state, (x, y) => inside.has(`${x},${y}`))).not.toBe(before.in);
    expect(terrainOf(state, (x, y) => !inside.has(`${x},${y}`))).toBe(before.out);
    expect(ctx.registry.validatePostStroke(state)).toEqual([]);
    expect(outcome.scopeEmpty).toBeUndefined();
  });

  it('holds for a planet of the generator\'s own, water and all', async () => {
    __resetCandidateCache();
    const state = realState();
    const ctx = ctxOf(state);
    await generateMap(ctx, {
      config: defaultConfig('designed', { maxElevation: 8, richness: 1, seed: 7 }),
      region: null,
    });

    const region = centreRegion(state, 20);
    const inside = new Set(region.map((c) => `${c.x},${c.y}`));
    const beforeOut = terrainOf(state, (x, y) => !inside.has(`${x},${y}`));

    const outcome = await generateMap(ctx, {
      config: defaultConfig('designed', { maxElevation: 8, richness: 0.7, seed: 42, region }),
      region,
    });

    expect(outcome.violations).toEqual([]);
    expect(outcome.placed).toBeGreaterThan(0);
    expect(terrainOf(state, (x, y) => !inside.has(`${x},${y}`))).toBe(beforeOut);
    expect(ctx.registry.validatePostStroke(state)).toEqual([]);
  });

  it('lands the same map whether the run is replayed from a candidate or built again', async () => {
    const recipe = (region: MacroCoord[]): GenerateConfig => defaultConfig('designed', { maxElevation: 8, richness: 0.7, seed: 42, region });

    const landed: string[] = [];
    for (const viaCandidate of [false, true]) {
      __resetCandidateCache();
      const state = realState();
      const ctx = ctxOf(state);
      await generateMap(ctx, { config: pictureRecipe(state), region: null });
      const region = centreRegion(state, 14);
      const candidate = viaCandidate
        ? await generateCandidate(ctx, { config: recipe(region), region })
        : null;
      const outcome = await generateMap(ctx, { config: recipe(region), region, candidate });
      expect(outcome.violations).toEqual([]);
      landed.push(terrainOf(state, () => true));
    }
    expect(landed[0]).toBe(landed[1]);
  });

  it('takes a Clear back without the map outside its scope reverting it', async () => {
    __resetCandidateCache();
    const state = realState();
    const ctx = ctxOf(state);
    await generateMap(ctx, { config: pictureRecipe(state), region: null });

    const region = centreRegion(state, 14);
    const inside = new Set(region.map((c) => `${c.x},${c.y}`));
    const before = terrainOf(state, (x, y) => inside.has(`${x},${y}`));

    const outcome = clearGenerated(ctx, { region });
    expect(outcome.violations).toEqual([]);
    expect(outcome.removedCells).toBeGreaterThan(0);
    // What stands in the region is the seam the ground outside needs.
    expect(terrainOf(state, (x, y) => inside.has(`${x},${y}`))).not.toBe(before);
    expect(ctx.registry.validatePostStroke(state)).toEqual([]);
  });
});
