// The designed pipeline as it reaches a map: plans committed through the live RuleRegistry and read
// back with the evaluation harness's scorers, since a plan promising a building is not the rules
// accepting it. Every placement is legal by construction, so a refusal, a post-stroke violation or a
// missing anchor is a defect, never an expected loss.
import { describe, it, expect } from 'vitest';

import { MAP_TEMPLATES } from '../../../../config/maps/index';
import { TerrainType, type GridState, type MacroCoord, type MapTemplate } from '../../../../core/model/types';
import { categoryOf } from '../../../../state/catalog/catalog';
import { objectRect } from '../../../../state/objects/object-geometry';
import { evaluateMap } from '../../../_support/design-eval';
import { buildDesigned, designedMap, memo, type DesignedRun } from './_designed-map';
import { templateLandmarkObjects } from '../../../../core/model/planet/landmarks';
import { createGridState } from '../../../../core/model/planet/template';
import { defaultConfig, type GenerateConfig } from '../../../../tools/generation/recipe';
import { runCandidateOn } from '../../../../tools/generation/run/generation-run';
import { ELEVATION_MAX } from '../../../../core/game/profile';
import { ItemCategory } from '../../../../config/catalog/categories';

const HEXIA = MAP_TEMPLATES['hexia']!;
const TAFA = MAP_TEMPLATES['tafa']!;
const SEEDS = Array.from({ length: 10 }, (_, i) => 1 + i * 7919);
const DEFAULT_RICHNESS = 0.5;

/** One designed map, generated once per (seed, template, richness) for this file. Read-only: a
 *  test that edits the map builds its own with `buildDesigned`. */
function build(seed: number, template: MapTemplate, richness = DEFAULT_RICHNESS): DesignedRun {
  return designedMap(seed, template, { richness });
}

/** The map's content as one string, without object ids: each run mints fresh ones, so
 *  `mapFingerprint` (which mixes them in) differs between two identical runs. */
function contentDigest(state: GridState): string {
  const cells: string[] = [];
  for (let y = 0; y < state.template.height; y++) {
    for (let x = 0; x < state.template.width; x++) {
      const t = state.cells[y]![x]!.terrain;
      if (t) cells.push(`${x},${y},${t.type},${t.elevation}`);
    }
  }
  const objects = [...state.objects.values()]
    .map((o) => `${o.catalogId}@${o.position.x},${o.position.y}r${o.rotation}e${o.elevation}`)
    .sort();
  return `${cells.join('|')}#${objects.join('|')}`;
}

const pavedCells = (state: GridState): Set<string> => {
  const out = new Set<string>();
  for (const o of state.objects.values()) {
    if (categoryOf(o) !== ItemCategory.Road) continue;
    const r = objectRect(o);
    for (let y = Math.floor(r.y); y < Math.ceil(r.y + r.h); y++) {
      for (let x = Math.floor(r.x); x < Math.ceil(r.x + r.w); x++) out.add(`${x},${y}`);
    }
  }
  return out;
};

describe('the hard ledger, on the committed map', () => {
  it('places every anchor exactly once, on both templates, at every seed', () => {
    for (const template of [HEXIA, TAFA]) {
      for (const seed of SEEDS) {
        const { state, outcome } = build(seed, template);
        const { hard, metrics } = evaluateMap(state);
        expect(outcome.anchors.unplaced, `${template.id}/${seed}`).toEqual([]);
        expect(hard.allAnchorsPlaced.missing, `${template.id}/${seed}`).toEqual([]);
        expect(hard.allAnchorsPlaced.repeated, `${template.id}/${seed}`).toEqual([]);
        expect(metrics.objects.anchors).toBe(metrics.objects.anchorsExpected);
      }
    }
  });

  it('passes the whole ledger, on both templates, at every seed', () => {
    for (const template of [HEXIA, TAFA]) {
      for (const seed of SEEDS) {
        const { state } = build(seed, template);
        const { hard } = evaluateMap(state);
        expect(hard.pass, `${template.id}/${seed}: `
          + `${hard.roadsConnected.reachableShare.toFixed(2)} reachable, `
          + `${hard.roadsConnected.deadEnds} dead ends, `
          + `${(100 * hard.noOneWideRoads.oneWideShare).toFixed(1)}% 1-wide, `
          + `${hard.streetsArrive.deadEnds}/${hard.streetsArrive.termini} ends arrive at nothing, `
          + `${hard.waterStory.tofu} tofu lakes and `
          + `${(100 * hard.waterStory.unaccountedShare).toFixed(0)}% of the water in no story`)
          .toBe(true);
      }
    }
  });

  it('holds the ledger across the richness range', () => {
    for (const richness of [0, 0.5, 1]) {
      const { state, outcome } = build(2026, HEXIA, richness);
      const ledger = evaluateMap(state).hard;
      expect(ledger.pass, `richness ${richness}: `
        + `${ledger.streetsArrive.deadEnds}/${ledger.streetsArrive.termini} ends arrive at nothing, `
        + `${ledger.allAnchorsPlaced.missing.length} anchors missing`).toBe(true);
      expect(outcome.anchors.unplaced, `richness ${richness}`).toEqual([]);
    }
  });
});

describe('the rules accept the whole plan', () => {
  it('has nothing refused and nothing reverted', () => {
    for (const template of [HEXIA, TAFA]) {
      for (const seed of SEEDS) {
        const { outcome, violations } = build(seed, template);
        expect(outcome.refused, `${template.id}/${seed}`).toEqual({ roads: 0, anchors: 0, lanes: 0, crossings: 0 });
        expect(violations, `${template.id}/${seed}`).toEqual([]);
      }
    }
  });

  it('commits every terrain layer the sculpt asked for', () => {
    for (const template of [HEXIA, TAFA]) {
      for (const seed of SEEDS.slice(0, 4)) {
        const { outcome, state } = build(seed, template);
        expect(outcome.terrain.refused, `${template.id}/${seed}`).toBe(0);
        expect(outcome.terrain.commands, `${template.id}/${seed}`).toBeGreaterThan(0);
        const shaped = state.cells.flat()
          .filter((c) => c.terrain && c.terrain.type !== TerrainType.None).length;
        expect(shaped, `${template.id}/${seed}`).toBeGreaterThan(500);
      }
    }
  });
});

describe('every door opens on a road', () => {
  it('puts pavement on the approach cell of every anchor, on both templates', () => {
    for (const template of [HEXIA, TAFA]) {
      const unroaded: number[] = [];
      for (const seed of SEEDS) {
        const { state, outcome } = build(seed, template);
        const paved = pavedCells(state);
        // A door the network cannot reach is reported rather than given a doorstep the plaza cannot
        // walk to. Over twenty-five seeds per template a map has at most 6 unroaded gates.
        expect(outcome.unroadedGates.length, `${template.id}/${seed}`).toBeLessThanOrEqual(7);
        unroaded.push(outcome.unroadedGates.length);
        // Every approach but the ones the outcome named is pavement.
        const named = new Set(outcome.unroadedGates.map((g) => g.catalogId));
        for (const p of outcome.anchors.placements) {
          if (named.has(p.catalogId)) continue;
          expect(paved.has(`${p.approach.x},${p.approach.y}`),
            `${template.id}/${seed} ${p.catalogId} approach ${p.approach.x},${p.approach.y}`).toBe(true);
        }
      }
      // These ten seeds average 1.1 (hexia) and 1.7 (tafa).
      const mean = unroaded.reduce((a, b) => a + b, 0) / unroaded.length;
      expect(mean, `${template.id}: mean ${mean.toFixed(1)} unroaded gates`).toBeLessThanOrEqual(2);
    }
  });

  it('keeps the doorstep clear of the neighbours, so a door is reached and not walled in', () => {
    for (const seed of SEEDS) {
      const { state, outcome } = build(seed, HEXIA);
      const walls = new Set<string>();
      for (const o of state.objects.values()) {
        const cat = categoryOf(o);
        if (cat !== ItemCategory.Building && cat !== ItemCategory.Facility) continue;
        const r = objectRect(o);
        for (let y = Math.floor(r.y); y < Math.ceil(r.y + r.h); y++) {
          for (let x = Math.floor(r.x); x < Math.ceil(r.x + r.w); x++) walls.add(`${x},${y}`);
        }
      }
      for (const p of outcome.anchors.placements) {
        expect(walls.has(`${p.approach.x},${p.approach.y}`),
          `seed ${seed}: ${p.catalogId} doorstep at ${p.approach.x},${p.approach.y}`).toBe(false);
      }
    }
  });
});

describe('determinism', () => {
  it('builds the same map twice from the same seed, and a different one from another', () => {
    const a = buildDesigned(31337, HEXIA, { richness: 0.7 });
    const b = buildDesigned(31337, HEXIA, { richness: 0.7 });
    expect(contentDigest(b.state)).toBe(contentDigest(a.state));
    expect(b.outcome.placed).toBe(a.outcome.placed);
    const c = buildDesigned(31338, HEXIA, { richness: 0.7 });
    expect(contentDigest(c.state)).not.toBe(contentDigest(a.state));
  });
});

// The painted region.

/** One designed run confined to `region` on a fresh map, through the app's own run (scope cleared,
 *  generator, seam repair, one commit). */
async function generateDesignedIn(seed: number, template: MapTemplate, richness: number, region: MacroCoord[]): Promise<{
  state: GridState; violations: number;
}> {
  const state: GridState = {
    template, cells: createGridState(template).cells, objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set(),
  };
  const plaza = (templateLandmarkObjects(template)[0] ?? null);
  if (plaza) state.objects.set(plaza.id, plaza);
  const config: GenerateConfig = defaultConfig('designed', { maxElevation: ELEVATION_MAX, seed, region, richness });
  const { outcome } = await runCandidateOn(state, { config, region, rules: 'default' });
  return { state, violations: outcome.violations.length };
}

/** `generateDesignedIn`, generated once per argument list for this file. Read-only. */
const designedIn = memo(generateDesignedIn);

/** Whether the run changed cell (x, y)'s terrain from what the fresh map holds there. */
function written(state: GridState, x: number, y: number): boolean {
  const before = FRESH.get(state.template.id)!.cells[y]![x]!.terrain;
  const after = state.cells[y]![x]!.terrain;
  return JSON.stringify(before ?? null) !== JSON.stringify(after ?? null);
}
const FRESH = new Map([HEXIA, TAFA].map((t) => [t.id, createGridState(t)] as const));

function rectRegion(x0: number, y0: number, x1: number, y1: number): MacroCoord[] {
  const out: MacroCoord[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y });
  return out;
}

describe('a designed run inside a painted region', () => {
  // Three parts of the planet's design: the northern backing band, the town around the plaza and the
  // southern ground.
  const REGIONS: readonly (readonly [string, MacroCoord[]])[] = [
    ['the wall', rectRegion(40, 12, 96, 40)],
    ['the town', rectRegion(50, 62, 104, 96)],
    ['the south', rectRegion(30, 96, 90, 126)],
  ];

  it('touches nothing outside it: no cell written, no object placed', async () => {
    for (const [what, region] of REGIONS) {
      for (const seed of [12345, 777]) {
        const { state, violations } = await designedIn(seed, HEXIA, 1, region);
        const inside = new Set(region.map((c) => `${c.x},${c.y}`));
        const where = `${what}/seed ${seed}`;

        for (let y = 0; y < HEXIA.height; y++) {
          for (let x = 0; x < HEXIA.width; x++) {
            if (!written(state, x, y)) continue;
            expect(inside.has(`${x},${y}`), `${where}: terrain at ${x},${y}`).toBe(true);
          }
        }
        // By whole footprint: a corner check would miss a building, a deck or a half-grid ramp.
        for (const o of state.objects.values()) {
          if (o.locked) continue;   // the template's own plaza was there before the run
          const r = objectRect(o);
          for (let y = Math.floor(r.y); y < Math.ceil(r.y + r.h); y++) {
            for (let x = Math.floor(r.x); x < Math.ceil(r.x + r.w); x++) {
              expect(inside.has(`${x},${y}`), `${where}: ${o.catalogId} covers ${x},${y}`).toBe(true);
            }
          }
        }
        expect(violations, where).toBe(0);
      }
    }
  });

  it('lands what the planet design put there: a region over the town comes back built', async () => {
    const [, town] = REGIONS[1]!;
    const { state } = await designedIn(12345, HEXIA, 1, town);
    let paved = 0, plants = 0, terrain = 0;
    for (const o of state.objects.values()) {
      if (o.locked) continue;
      const cat = categoryOf(o);
      if (cat === ItemCategory.Road) paved++;
      else if (cat === ItemCategory.Tree || cat === ItemCategory.Flora) plants++;
    }
    for (let y = 0; y < HEXIA.height; y++) for (let x = 0; x < HEXIA.width; x++) if (written(state, x, y)) terrain++;
    // A confinement gate that built nothing would pass the previous test; this one would not.
    expect(paved, 'streets inside the region').toBeGreaterThan(25);
    expect(plants, 'planting inside the region').toBeGreaterThan(25);
    expect(terrain, 'terrain inside the region').toBeGreaterThan(25);
  });

  it('is the SAME planet either way: a scoped run matches the whole one, cropped', async () => {
    const [, town] = REGIONS[1]!;
    const inside = new Set(town.map((c) => `${c.x},${c.y}`));
    const whole = designedMap(777, HEXIA, { richness: 1, maxElevation: ELEVATION_MAX }).state;
    const scoped = (await designedIn(777, HEXIA, 1, town)).state;
    // Terrain only: objects are placed against the map as it stands, and a scoped run's
    // neighbours differ.
    let compared = 0, same = 0;
    for (let y = 0; y < HEXIA.height; y++) {
      for (let x = 0; x < HEXIA.width; x++) {
        if (!inside.has(`${x},${y}`)) continue;
        compared++;
        const a = whole.cells[y]![x]!.terrain, b = scoped.cells[y]![x]!.terrain;
        if ((a?.type ?? null) === (b?.type ?? null) && (a?.elevation ?? 0) === (b?.elevation ?? 0)) same++;
      }
    }
    // The crop cuts some terraces off their support outside it, so the rules refuse a few boundary
    // cells.
    expect(same / compared, `terrain agreement ${same}/${compared}`).toBeGreaterThan(0.9);
  });
});
