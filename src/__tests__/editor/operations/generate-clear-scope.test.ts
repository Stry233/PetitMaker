/**
 * What `clearGenerated` takes back.
 *
 * Clear is the counterpart of the button beside it, so it is bounded by what that button did: the
 * region the last run was given, and the authorship the run left behind. Reading the current
 * painted region instead reads one a finished run has already dropped, so a Clear right after
 * generating into a region falls back to the whole map and scrubs everything, the person's own work
 * included. A caller therefore passes the region it was given (the shell always passes null),
 * never the one the store is holding now.
 *
 * A map just opened has no run, whatever generated content its save brought, so Clear takes nothing
 * from it until it is generated on again.
 */
import { placeObjectCommand } from '../../../core/model/command-build';
import { describe, it, expect, beforeEach } from 'vitest';
import { clearGenerated, generateMap, newMap, transferMap } from '../../../editor/operations';
import { runCommand } from '../../../editor/commands/run';
import { currentEditor, editorPort } from '../../../editor/session/context';
import { getImportFileDeps } from '../../../editor/session/import-deps';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules/index';
import { getMapTemplate } from '../../../config/maps';
import { createGrid, getCell } from '../../../core/model/grid-model';
import { isBuildableZone } from '../../../core/game/zones';
import { generateObjectId } from '../../../core/model/object-id';
import type { GridState, MacroCoord, PlacedObject } from '../../../core/model/types';
import { defaultConfig, type GenerateConfig } from '../../../tools/generation/recipe';
import { ProvSource } from '../../../core/provenance/types';
import { openSave } from '../../../io/import/open-save';
import { serialize } from '../../../io/save/json-codec';

const config = (seed: number): GenerateConfig => defaultConfig('designed', { maxElevation: 8, seed, richness: 1 });

/** A square of buildable cells in the west half, well clear of the plaza. */
function westRegion(state: GridState, half: number): MacroCoord[] {
  const { width, height } = state.template;
  let best = { x: 0, y: 0, n: -1 };
  for (let y = 16; y < height - 16; y += 4) for (let x = 16; x < width * 0.4; x += 4) {
    let n = 0;
    for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) {
      const c = getCell(state.cells, x + dx, y + dy);
      if (c && isBuildableZone(c.zone)) n++;
    }
    if (n > best.n) best = { x, y, n };
  }
  const out: MacroCoord[] = [];
  for (let y = best.y - half; y <= best.y + half; y++) for (let x = best.x - half; x <= best.x + half; x++) {
    const c = getCell(state.cells, x, y);
    if (c && isBuildableZone(c.zone)) out.push({ x, y });
  }
  return out;
}

const gs = (): GridState => useEditorStore.getState().gridState!;

/** The open map's terrain and objects by value, as a save writes them. */
function mapValue(): string {
  const { cells, objects } = JSON.parse(serialize(gs())) as { cells: unknown; objects: unknown };
  return JSON.stringify({ cells, objects });
}

/** Saves the open map and opens the save, as a visit that returns to it does. */
function saveAndOpenAgain(): void {
  getImportFileDeps().loadMap(openSave(serialize(gs()), gs().template));
}

/** Places a tree on the first of `cells` that takes one, by hand or as the assistant writes. */
function plant(cells: readonly MacroCoord[], source: ProvSource): PlacedObject {
  const exec = useEditorStore.getState().commandExecutor!;
  for (const c of cells) {
    const o: PlacedObject = { id: generateObjectId(), catalogId: 'tree-apple', position: c, rotation: 0, elevation: 0 };
    if (exec.transaction({ source: { source } }, () => exec.execute(placeObjectCommand(o))).success) return o;
  }
  throw new Error('no cell took a tree');
}

/** Run a generation the way the shell does, and wait for it. */
async function generate(seed: number, region: MacroCoord[] | null): Promise<void> {
  await generateMap(currentEditor()!, { config: config(seed), region });
}

describe('Generate → Clear', () => {
  beforeEach(() => {
    useEditorStore.getState().initMap(getMapTemplate('hexia')!, createDefaultRegistry());
  });

  it('[GEN-10] takes back the last run\'s region, not the map, and not the person\'s own work', async () => {
    // A whole-map generation first, so there is generated content outside the region to come.
    await generate(42, null);
    const wholeMap = gs().objects.size;
    expect(wholeMap, 'the full generation placed something').toBeGreaterThan(50);

    // Then a region run. Nothing remembers the painted region afterwards, yet Clear must still know
    // the scope.
    const region = westRegion(gs(), 12);
    const inRegion = new Set(region.map((c) => `${c.x},${c.y}`));
    await generate(42, region);

    // Somebody plants a tree inside that region, by hand.
    const exec = useEditorStore.getState().commandExecutor!;
    let mine: PlacedObject | null = null;
    for (const c of region) {
      const o: PlacedObject = { id: generateObjectId(), catalogId: 'tree-apple', position: c, rotation: 0, elevation: 0 };
      if (exec.execute(placeObjectCommand(o)).success) { mine = o; break; }
    }
    expect(mine, 'planted a tree in the region').not.toBeNull();

    const outsideBefore = [...gs().objects.values()]
      .filter((o) => !o.locked && !inRegion.has(`${o.position.x},${o.position.y}`)).length;
    expect(outsideBefore, 'the rest of the map holds the full run\'s work').toBeGreaterThan(20);

    clearGenerated(currentEditor()!, { region: null });

    const after = [...gs().objects.values()].filter((o) => !o.locked);
    const outsideAfter = after.filter((o) => !inRegion.has(`${o.position.x},${o.position.y}`)).length;
    expect(outsideAfter, 'nothing outside the region was touched').toBe(outsideBefore);
    expect(gs().objects.has(mine!.id), 'the hand-planted tree stayed').toBe(true);
    expect(after.filter((o) => inRegion.has(`${o.position.x},${o.position.y}`) && o.id !== mine!.id))
      .toEqual([]);
  });

  it('takes the whole map back when the run had no region', async () => {
    await generate(42, null);
    expect(gs().objects.size).toBeGreaterThan(50);

    clearGenerated(currentEditor()!, { region: null });
    expect([...gs().objects.values()].filter((o) => !o.locked)).toEqual([]);
  });

  it("[GEN-11] keeps each map's own scope: a map opened in between starts with none", async () => {
    const parked = currentEditor()!;
    const region = westRegion(parked.state, 6);
    await generateMap(parked, { config: defaultConfig('maze', { maxElevation: 2, seed: 7 }), region });

    useEditorStore.getState().initMap(getMapTemplate('hexia')!, createDefaultRegistry());
    expect(clearGenerated(currentEditor()!, { region: null }).cells, 'the new map has no scope').toEqual([]);
    expect(clearGenerated(parked, { region: null }).cells, 'the parked map kept its own').toEqual(region);
  });

  it('[GEN-11] takes nothing off a saved map opened again, what Generate and the assistant built included', async () => {
    const region = westRegion(gs(), 12);
    const inRegion = new Set(region.map((c) => `${c.x},${c.y}`));
    await generate(42, null);
    const elsewhere: MacroCoord[] = [];
    for (let y = 20; y < gs().template.height - 20; y++) for (let x = Math.ceil(gs().template.width * 0.6); x < gs().template.width - 20; x++) {
      if (!inRegion.has(`${x},${y}`)) elsewhere.push({ x, y });
    }
    const assistants = plant(elsewhere, ProvSource.AiWrite);
    const mine = plant(elsewhere, ProvSource.Human);

    saveAndOpenAgain();
    const opened = mapValue();
    const depth = useEditorStore.getState().commandExecutor!.historyDepth();
    expect(gs().objects.size, 'the opened map holds the run').toBeGreaterThan(50);

    expect(await runCommand('generate.clear'), 'no run stands on this map to take back').toMatchObject({ ok: false });
    expect(mapValue(), 'the opened map is as it was saved').toBe(opened);
    expect(clearGenerated(currentEditor()!, { region: null })).toMatchObject({ removedCells: 0, removedObjects: 0 });
    expect(mapValue()).toBe(opened);
    expect(useEditorStore.getState().commandExecutor!.historyDepth(), 'and no undo step was added').toBe(depth);

    // Generated on again in the west, Clear takes that run's region back and leaves the east half alone.
    await generate(7, region);
    const east = (): string[] => [...gs().objects.values()]
      .filter((o) => o.position.x >= gs().template.width / 2).map((o) => o.id).sort();
    const eastBefore = east();
    expect(eastBefore.length, 'the east half holds the saved run').toBeGreaterThan(50);
    expect(await runCommand('generate.clear')).toMatchObject({ ok: true });
    expect(east(), 'the half of the planet away from the new run was not touched').toEqual(eastBefore);
    expect([...gs().objects.values()].filter((o) => !o.locked && inRegion.has(`${o.position.x},${o.position.y}`))).toEqual([]);
    expect(gs().objects.has(assistants.id), 'what the assistant built before the save stayed').toBe(true);
    expect(gs().objects.has(mine.id)).toBe(true);
  });

  it('[GEN-11] a file opened after a scoped run starts with no scope', async () => {
    const scope = [{ x: 40, y: 40 }, { x: 41, y: 40 }, { x: 40, y: 41 }, { x: 41, y: 41 }];
    await generateMap(currentEditor()!, { config: defaultConfig('designed', { maxElevation: 4, seed: 3, richness: 1 }), region: scope });
    const template = getMapTemplate(undefined);
    getImportFileDeps().loadMap({ template, cells: createGrid(template), objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() });
    expect(clearGenerated(currentEditor()!, { region: null }).cells).not.toEqual(scope);
  });
});

describe('opening a planet by id', () => {
  beforeEach(() => newMap(editorPort, 'hexia'));

  it('refuses an id no built-in holds, and leaves the map where it was', () => {
    const before = currentEditor()!.state;
    expect(() => newMap(editorPort, 'custom-unknown')).toThrow(/Unknown map template/);
    expect(() => transferMap(editorPort, currentEditor()!, { target: 'custom-unknown' })).toThrow(/Unknown map template/);
    expect(currentEditor()!.state).toBe(before);
  });
});
