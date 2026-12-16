/**
 * What a generation confined to a painted region may touch, and what Clear may take back.
 *
 * The panel's seed does not change between clicks, so ids must not derive from it: `state.objects` is
 * keyed by id, and a reissued id would replace an object in the earlier region. Clear works on the
 * remembered region (a finished run has dropped the painted one) and spares a person's own work.
 */
import { placeObjectCommand } from '../../../core/model/command-build';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CommandExecutor } from '../../../core/commands/command-executor';
import { getCell } from '../../../core/model/grid-model';
import { templateLandmarkObjects } from '../../../core/model/planet/landmarks';
import { isBuildableZone } from '../../../core/game/zones';
import { createGridState } from '../../../core/model/planet/template';
import { generateTerrain, clearAllObjects, clearAllTerrain } from '../../../tools/generation';
import { generateObjectId } from '../../../core/model/object-id';
import { ProvSource } from '../../../core/provenance/types';
import type { Command, GridState, MacroCoord, MapTemplate, PlacedObject } from '../../../core/model/types';
import { defaultConfig } from '../../../tools/generation/recipe';
import { forEachFootprintCell } from '../../../tools/placement/object';
import { makeExecutor } from '../../_support/map-state';

function realState(): GridState {
  const template = JSON.parse(readFileSync('src/config/maps/hexia.json', 'utf8')) as MapTemplate;
  const objects = new Map<string, PlacedObject>();
  const plaza = (templateLandmarkObjects(template)[0] ?? null);
  if (plaza) objects.set(plaza.id, plaza);
  return { template, cells: createGridState(template).cells, objects, objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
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

/** The roomiest open grass on one side of the map, a region the generator can actually fill. */
function grassSpot(state: GridState, side: 'w' | 'e'): MacroCoord {
  const { width, height } = state.template;
  let best = { x: 0, y: 0, n: -1 };
  for (let y = 16; y < height - 16; y += 4) for (let x = 16; x < width - 16; x += 4) {
    if (side === 'w' ? x > width * 0.4 : x < width * 0.6) continue;
    let n = 0;
    for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) {
      const c = getCell(state.cells, x + dx, y + dy);
      if (c && isBuildableZone(c.zone) && !c.terrain) n++;
    }
    if (n > best.n) best = { x, y, n };
  }
  return { x: best.x, y: best.y };
}

/** One Generate run, as the panel does it: clear the scope, then build; under the Procedural
 *  source, which is what marks the result as the generator's work. */
async function generate(state: GridState, exec: CommandExecutor, seed: number, region: MacroCoord[] | null) {
  const config = defaultConfig('designed', { maxElevation: 8, richness: 1, seed, region });
  const exe = (c: Command) => exec.execute(c);
  return exec.transaction({ source: { source: ProvSource.Procedural, tool: 'generate', procedural: { seed, algorithm: 'designed', configHash: '' } } }, () => {
    clearAllObjects({ state, execute: exe }, { region });
    clearAllTerrain({ state, execute: exe }, { region });
    return exec.transaction({ silent: true }, () => generateTerrain({ state, execute: exe, reg: exec.getRegistry() }, config));
  });
}

/** The objects a run left standing, by id → what they are. */
function snapshot(state: GridState): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, o] of state.objects) if (!o.locked) out.set(id, `${o.catalogId}@${o.position.x},${o.position.y}`);
  return out;
}

describe('generating into a region', () => {
  it('leaves an earlier region\'s placements exactly as they were', async () => {
    const state = realState();
    const exec = makeExecutor(state);
    const west = grassSpot(state, 'w'), east = grassSpot(state, 'e');
    const regionA = square(state, west.x, west.y, 14);
    const regionB = square(state, east.x, east.y, 14);
    const inB = new Set(regionB.map((c) => `${c.x},${c.y}`));

    await generate(state, exec, 42, regionA);
    const afterA = snapshot(state);
    expect(afterA.size, 'the first region got placements').toBeGreaterThan(20);

    await generate(state, exec, 42, regionB);   // the panel's seed is the same on every click
    const afterB = snapshot(state);
    const lost = [...afterA].filter(([id, what]) => !inB.has(what.slice(what.indexOf('@') + 1)) && afterB.get(id) !== what);
    expect(lost.map(([, what]) => what).slice(0, 5)).toEqual([]);
  });

  it('lays every piece, half-step furniture included, on cells inside the region', async () => {
    // The region is centred on a half-step piece a whole-planet run lays, so the scoped run has
    // furniture at half-cell positions to lay or leave out.
    const whole = realState();
    await generate(whole, makeExecutor(whole), 42, null);
    const half = (o: PlacedObject) => !o.locked && (!Number.isInteger(o.position.x) || !Number.isInteger(o.position.y));
    const piece = [...whole.objects.values()].find(half);
    expect(piece, 'a whole-planet run lays a half-step piece').toBeDefined();
    const state = realState();
    const region = square(state, Math.floor(piece!.position.x), Math.floor(piece!.position.y), 10);
    const inside = new Set(region.map((c) => `${c.x},${c.y}`));
    await generate(state, makeExecutor(state), 42, region);
    const laid = [...state.objects.values()].filter((o) => !o.locked);
    const outside: string[] = [];
    for (const o of laid) forEachFootprintCell(o, (x, y) => { if (!inside.has(`${x},${y}`)) outside.push(`${o.catalogId} at ${o.position.x},${o.position.y} covers ${x},${y}`); });
    expect(outside.slice(0, 5)).toEqual([]);
  });

  it('never reissues an id a standing object already holds', async () => {
    const state = realState();
    const exec = makeExecutor(state);
    const spot = grassSpot(state, 'w');
    const held = new Map<string, string>();
    for (const seed of [42, 42, 7]) {
      await generate(state, exec, seed, square(state, spot.x, spot.y, 10));
      const now = snapshot(state);
      // An id present in both runs is still the same object.
      const stolen = [...now].filter(([id, what]) => held.has(id) && held.get(id) !== what);
      expect(stolen.slice(0, 5)).toEqual([]);
      for (const [id, what] of now) held.set(id, what);
    }
  });
});

describe('clearing after a generation', () => {
  it('takes back the generator\'s work and leaves the map\'s own', async () => {
    const state = realState();
    const exec = makeExecutor(state);
    const west = grassSpot(state, 'w'), east = grassSpot(state, 'e');
    const region = square(state, west.x, west.y, 14);

    await generate(state, exec, 42, region);
    const genCount = [...state.objects.values()].filter((o) => !o.locked).length;
    expect(genCount, 'the region got placements').toBeGreaterThan(20);

    // A person's trees inside and outside the region, placed through the command path so they are
    // recorded as human work.
    const inRegion = new Set(region.map((c) => `${c.x},${c.y}`));
    const plant = (near: MacroCoord, want: boolean): PlacedObject => {
      for (let r = 0; r < 40; r++) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r]]) {
        const p = { x: near.x + dx!, y: near.y + dy! };
        if (inRegion.has(`${p.x},${p.y}`) !== want) continue;
        const o: PlacedObject = { id: generateObjectId(), catalogId: 'tree-apple', position: p, rotation: 0, elevation: 0 };
        if (exec.execute(placeObjectCommand(o)).success) return o;
      }
      throw new Error('nowhere to plant');
    };
    const mine = [plant(west, true), plant(east, false)];

    // Clear, as the panel does it after a run: the remembered region, sparing what a person made.
    const prov = exec.getAuthorship();
    const exe = (c: Command) => exec.execute(c);
    clearAllObjects({ state, execute: exe }, { region, spare: (o) => prov.objectAuthor(o.id) === 'human' });
    clearAllTerrain({ state, execute: exe }, { region, spare: (x, y) => prov.cellAuthor(x, y) === 'human' });

    for (const o of mine) expect(state.objects.has(o.id), `the tree at ${o.position.x},${o.position.y} survived`).toBe(true);
    const left = [...state.objects.values()].filter((o) => !o.locked && !mine.some((m) => m.id === o.id));
    // A half-step piece is read by the cells it covers, since its half-cell position names none.
    expect(left.filter((o) => { let hit = false; forEachFootprintCell(o, (x, y) => { hit ||= inRegion.has(`${x},${y}`); }); return hit; })).toEqual([]);
  });

  it('scrubs a map that carries no authorship, as it always did', () => {
    // A map loaded from a save without provenance: nothing is anybody's, so nothing is spared.
    const state = realState();
    const exec = makeExecutor(state);
    const spot = grassSpot(state, 'w');
    const obj: PlacedObject = { id: 'loaded-1', catalogId: 'tree-apple', position: spot, rotation: 0, elevation: 0 };
    state.objects.set(obj.id, obj);   // no command, so no authorship
    const prov = exec.getAuthorship();
    clearAllObjects({ state, execute: (c: Command) => exec.execute(c) }, { spare: (o) => prov.objectAuthor(o.id) === 'human' });
    expect(state.objects.has('loaded-1')).toBe(false);
  });
});
