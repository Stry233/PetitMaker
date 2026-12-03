/**
 * Carrying a build onto a custom planet: the planet's mountains arrive with it and the build wins
 * where they overlap. The preview runs the same transfer on a detached map, reports what the real
 * one drops in destination coordinates, and leaves the live editor untouched.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { generateMap, newMap, requestTransferPreview, transferMap } from '../../../editor/operations';
import { transferPreviewOf } from '../../../tools/generation/run/planet-preview';
import { anchorOffset } from '../../../tools/generation/transfer';
import { currentEditor, editorPort } from '../../../editor/session/context';
import { getMapTemplate } from '../../../config/maps';
import { createDefaultRegistry } from '../../../rules';
import { getCell } from '../../../core/model/grid-model';
import { landmarkObjects } from '../../../core/model/landmarks';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { mapFingerprint } from '../../../core/model/fingerprint';
import { useEditorStore } from '../../../state/store';
import { createGridState, hasOriginalTerrain, terrainFromArrays } from '../../../core/model/template';
import { CommandType, TerrainType } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import type { GridState, MacroCoord, MapTemplate } from '../../../core/model/types';
import { defaultConfig, type GenerateConfig } from '../../../tools/generation/recipe';
import { ANCHOR_LANDMARK } from '../../_support/anchor';
import { buildTransfer } from '../../../tools/generation/transfer';

const rules = createDefaultRegistry();

/** Grass inside a two-cell void rim, a 3 x 3 plaza at the centre, and optional mountains. */
function customPlanet(id: string, size: number, terrain?: (x: number, y: number) => number): MapTemplate {
  const zones: CellZone[][] = [];
  for (let y = 0; y < size; y++) {
    const row: CellZone[] = [];
    for (let x = 0; x < size; x++) row.push(x < 2 || y < 2 || x >= size - 2 || y >= size - 2 ? CellZone.Void : CellZone.Grass);
    zones.push(row);
  }
  const plazaAt = size / 2 - 1.5;
  const heights = terrain && Array.from({ length: size * size }, (_, i) => terrain(i % size, Math.floor(i / size)));
  const cells = heights && terrainFromArrays({ width: size, height: size, zones }, heights);
  return {
    id: `custom-${id}`, name: { en: id }, width: size, height: size, zones,
    landmarks: [{ id: ANCHOR_LANDMARK.id, x: plazaAt, y: plazaAt, width: 3, height: 3 }],
    ...(cells ? { cells } : {}),
  };
}

function takesTerrain(state: GridState, x: number, y: number): boolean {
  const cell = getCell(state.cells, x, y);
  if (!cell || cell.terrain) return false;
  return rules.validatePreCommand({
    type: CommandType.PaintTerrain, cells: [{ x, y }], terrainType: TerrainType.Mountain, elevation: 1,
  }, state).length === 0;
}

/** A source cell that takes terrain and lands where `where` accepts, scanning outward from the plaza. */
function sourceCellLanding(source: GridState, offset: MacroCoord, where: (d: MacroCoord) => boolean): MacroCoord {
  for (let y = 0; y < source.template.height; y++) {
    for (let x = 0; x < source.template.width; x++) {
      if (where({ x: x + offset.x, y: y + offset.y }) && takesTerrain(source, x, y)) return { x, y };
    }
  }
  throw new Error('no source cell lands there');
}

function paint(cells: MacroCoord[], elevation: number): void {
  const kit = currentEditor()!;
  const watermark = kit.executor.beginStroke();
  // A block stands on the tier below it, so a column is raised one tier at a time.
  for (let tier = 1; tier <= elevation; tier++) {
    const result = kit.executor.execute({
      type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: tier,
    });
    expect(result.success, JSON.stringify(result)).toBe(true);
  }
  watermark.commit();
}

const key = (c: MacroCoord): string => `${c.x},${c.y}`;

/** The terrain cells `state`'s landmarks rest on, which a transfer leaves behind with them. */
function underLandmarks(state: GridState): Set<string> {
  return new Set(landmarkObjects(state).flatMap((o) => terrainCellsUnder({ x: o.position.x, y: o.position.y, w: o.width ?? 0, h: o.height ?? 0 })).map(key));
}

const makeFresh = (t: MapTemplate): GridState => createGridState(t);

beforeEach(() => newMap(editorPort, 'hexia'));

describe('carrying between planets whose plazas lie half a cell apart', () => {
  const shifted = (id: string, dx: number, dy: number): MapTemplate => {
    const t = customPlanet(id, 40);
    const [p] = t.landmarks;
    return { ...t, landmarks: [{ ...p!, x: p!.x + dx, y: p!.y + dy }] };
  };

  it('moves back by exactly the offset it moved there by', () => {
    const a = customPlanet('a', 40);
    for (const [dx, dy] of [[0.5, 0.5], [-0.5, 0.5], [0.5, -1.5], [1, -0.5], [-2.5, 0]] as const) {
      const b = shifted('b', dx, dy);
      const there = anchorOffset(a, b), back = anchorOffset(b, a);
      expect({ x: there.x + back.x, y: there.y + back.y }, `${dx},${dy}`).toEqual({ x: 0, y: 0 });
      expect(Math.abs(there.x - dx) <= 0.5 && Math.abs(there.y - dy) <= 0.5).toBe(true);
    }
  });

  it('brings a mountain back to the cell it left', () => {
    const a = customPlanet('a', 40), b = shifted('b', 0.5, 0.5);
    const source = makeFresh(a);
    source.cells[10]![10]!.terrain = { type: TerrainType.Mountain, elevation: 1 };
    const back = buildTransfer(buildTransfer(source, b).dest, a).dest;
    expect(back.cells[10]![10]!.terrain).toMatchObject({ type: TerrainType.Mountain, elevation: 1 });
  });
});

describe('the preview reports what the transfer drops', () => {
  it('names a cell that lands on sea, and one that lands off the planet, in destination coordinates', () => {
    const target = customPlanet('small', 40);
    const source = currentEditor()!.state;
    const offset = anchorOffset(source.template, target);

    const interior = (d: MacroCoord) => d.x >= 5 && d.x <= 12 && d.y >= 5 && d.y <= 12;
    const onSea = (d: MacroCoord) => d.x === 1 && d.y >= 10 && d.y <= 30;
    const offPlanet = (d: MacroCoord) => d.x === -4 && d.y >= 10 && d.y <= 30;
    const kept = sourceCellLanding(source, offset, interior);
    const sea = sourceCellLanding(source, offset, onSea);
    const off = sourceCellLanding(source, offset, offPlanet);
    for (const c of [kept, sea, off]) paint([c], 1);

    const preview = transferPreviewOf(currentEditor()!.state, target);
    const at = (c: MacroCoord): MacroCoord => ({ x: c.x + offset.x, y: c.y + offset.y });

    const dropped = new Set(preview.dropped.map(key));
    expect(dropped.has(key(at(sea)))).toBe(true);
    expect(dropped.has(key(at(off)))).toBe(true);
    expect(dropped.has(key(at(kept)))).toBe(false);
    expect(preview.dropped).toHaveLength(2);
    expect(preview.moved).toEqual({ cells: 1, objects: 0 });
    expect(preview.droppedCounts).toEqual({ cells: 2, objects: 0 });

    expect(preview.state.template.id).toBe(target.id);
    expect(getCell(preview.state.cells, at(kept).x, at(kept).y)?.terrain?.elevation).toBe(1);
    expect(getCell(preview.state.cells, at(sea).x, at(sea).y)?.terrain ?? null).toBeNull();
  });

  it('counts a dropped object and marks its footprint', () => {
    const target = customPlanet('small-objects', 40);
    const kit = currentEditor()!;
    const offset = anchorOffset(kit.state.template, target);
    const spot = sourceCellLanding(kit.state, offset, (d) => d.x === -6 && d.y === 20);
    const watermark = kit.executor.beginStroke();
    expect(kit.executor.execute({
      type: CommandType.PlaceObject,       object: { id: 'tree-off', catalogId: 'tree-apple', position: { ...spot }, rotation: 0, elevation: 0 },
    }).success).toBe(true);
    watermark.commit();

    const preview = transferPreviewOf(kit.state, target);
    expect(preview.droppedCounts).toEqual({ cells: 0, objects: 1 });
    expect(preview.dropped.map(key)).toContain(key({ x: spot.x + offset.x, y: spot.y + offset.y }));
  });

  it('[PLAN-25] is what the real transfer arrives at', async () => {
    const config: GenerateConfig = defaultConfig('designed', { maxElevation: 4, seed: 31, richness: 1 });
    await generateMap(currentEditor()!, { config, region: null });
    const target = customPlanet('medium', 120, (x, y) => ((x * 7 + y * 3) % 23 === 0 ? 1 : 0));

    const preview = transferPreviewOf(currentEditor()!.state, target);
    const outcome = transferMap(editorPort, currentEditor()!, { target });

    expect(mapFingerprint(preview.state)).toBe(mapFingerprint(currentEditor()!.state));
    expect(preview.moved).toEqual(outcome.moved);
    expect(preview.droppedCounts).toEqual(outcome.dropped);
  });

  it('leaves the live editor untouched', async () => {
    const config: GenerateConfig = defaultConfig('designed', { maxElevation: 4, seed: 8, richness: 1 });
    await generateMap(currentEditor()!, { config, region: null });
    const before = useEditorStore.getState();
    const print = mapFingerprint(before.gridState!);
    const undo = before.commandExecutor!.historyDepth();

    transferPreviewOf(currentEditor()!.state, getMapTemplate('tafa'));

    const after = useEditorStore.getState();
    expect(after.gridState).toBe(before.gridState);
    expect(after.commandExecutor).toBe(before.commandExecutor);
    expect(mapFingerprint(after.gridState!)).toBe(print);
    expect(after.commandExecutor!.historyDepth()).toBe(undo);
    expect(after.gridState!.template.id).toBe('hexia');
  });
});

describe('a planet with its own terrain', () => {
  it('[PLAN-24] takes a carried build on its flat start, without its original terrain', () => {
    const target = customPlanet('hills', 40, (x, y) => (x === 8 && y === 30 ? 2 : 0));
    expect(hasOriginalTerrain(target)).toBe(true);
    transferMap(editorPort, currentEditor()!, { target });
    expect(getCell(currentEditor()!.state.cells, 8, 30)?.terrain ?? null).toBeNull();
  });

  it('[PLAN-24] lays a build exactly as it would on the bare planet', async () => {
    const config: GenerateConfig = defaultConfig('designed', { maxElevation: 4, seed: 4242, richness: 1 });
    await generateMap(currentEditor()!, { config, region: null });
    const source = currentEditor()!.state;
    const bare = customPlanet('wide', 200);
    const offset = anchorOffset(source.template, bare);
    // A mountain under every carried cell, water included; the ground under the plaza stays with it.
    const behind = underLandmarks(source);
    const carried = (x: number, y: number) => !!source.cells[y]?.[x]?.terrain && !behind.has(key({ x, y }));
    const hills = customPlanet('wide-hills', 200, (x, y) => (carried(x - offset.x, y - offset.y) ? 1 : 0));
    expect(source.cells.flat().some((c) => c.terrain?.type === TerrainType.Water)).toBe(true);
    expect(hasOriginalTerrain(hills)).toBe(true);

    const onBare = transferPreviewOf(currentEditor()!.state, bare);
    const onHills = transferPreviewOf(currentEditor()!.state, hills);

    expect(onHills.moved).toEqual(onBare.moved);
    expect(onHills.droppedCounts).toEqual(onBare.droppedCounts);
    const terrainOf = (state: GridState) => state.cells.map((row) => row.map((c) => c.terrain));
    expect(terrainOf(onHills.state)).toEqual(terrainOf(onBare.state));
  });
});

describe('asking for the preview', () => {
  const deferred = () => { let open!: () => void; const idle = new Promise<void>((r) => { open = r; }); return { idle, open }; };

  it('replays on this thread only once it is idle, where no worker runs', async () => {
    paint([{ x: 40, y: 40 }], 1);
    const target = getMapTemplate('tafa');
    const { idle, open } = deferred();
    let answered = false;
    const asked = requestTransferPreview(currentEditor()!.state, target, { signal: new AbortController().signal, whenIdle: () => idle });
    void asked.then(() => { answered = true; });
    await Promise.resolve();
    expect(answered).toBe(false);
    open();
    const preview = await asked;
    expect(mapFingerprint(preview!.state)).toBe(mapFingerprint(transferPreviewOf(currentEditor()!.state, target).state));
  });

  it('answers null for a request cancelled before it ran', async () => {
    const { idle, open } = deferred();
    const controller = new AbortController();
    const { signal } = controller;
    const asked = requestTransferPreview(currentEditor()!.state, getMapTemplate('tafa'), { signal, whenIdle: () => idle });
    controller.abort();
    open();
    expect(await asked).toBeNull();
  });

  it('does not wait for idle time for a request already cancelled', async () => {
    const whenIdle = vi.fn(async () => {});
    expect(await requestTransferPreview(currentEditor()!.state, getMapTemplate('tafa'), { signal: AbortSignal.abort(), whenIdle })).toBeNull();
    expect(whenIdle).not.toHaveBeenCalled();
  });

  it('replays on this thread when the worker pool cannot start', async () => {
    vi.stubGlobal('Worker', class { constructor() { throw new Error('worker blocked'); } });
    try {
      const target = getMapTemplate('tafa');
      const preview = await requestTransferPreview(currentEditor()!.state, target, { signal: new AbortController().signal, whenIdle: async () => {} });
      expect(preview?.state.template).toBe(target);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
