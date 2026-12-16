/**
 * Smart planting: the spray, and the per-tier adaptation.
 *
 * A held press keeps planting (one burst at the press, one per clock tick, one per few cells of
 * travel) and the whole hold folds to one undo entry, so undo takes back the gesture rather than a
 * puff of it. A disc over mixed elevations plants every tier as its own confined ecology run: run
 * once over all of them, the terraces' narrow bands starve inside the stand noise's glades. Held in
 * place, each burst ages the stand one succession step; the cards keep their promises as it ages, and
 * the hold never touches a plant it did not grow.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CommandExecutor } from '../../../../core/commands/command-executor';
import { TerrainType, type GridState, type MacroCoord, type PlacedObject } from '../../../../core/model/types';
import { placeObjectCommand } from '../../../../core/model/command-build';
import type { EditContext } from '../../../../core/commands/edit-context';
import { CHUNK_LOAD_LIMIT } from '../../../../core/game/profile';
import { ItemCategory } from '../../../../config/catalog/categories';
import { categoryOf } from '../../../../state/catalog/catalog';
import { getMapStats } from '../../../../state/map/map-stats';
import { applyMacro, type MacroId } from '../../../../tools/macros';
import { CLIMAX_STAGE, successionPalette } from '../../../../tools/macros/planting/succession';
import { MacroTool } from '../../../../tools/pointer/macros/macro-tool';
import type { HostedToolContext } from '../../../../tools/pointer/manager/host';
import { makeState, setTerrain, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx } from '../../../_support/tool-ctx';
import { cell, point } from '../../../_support/grid';

function installMap(size = 40): { state: GridState; exec: CommandExecutor } {
  const state = makeState(size, size);
  const exec = makeExecutor(state);
  return { state, exec };
}

function ctxFor(state: GridState, exec: CommandExecutor): HostedToolContext {
  return makeToolCtx(state, exec, undefined, {
    armedMacro: 'patch-tree',
    overlay: { showGhost: vi.fn(), clearGhost: vi.fn() } as unknown as HostedToolContext['overlay'],
  });
}

const at = (x: number, y: number): MacroCoord => ({ x, y });

afterEach(() => {
  vi.useRealTimers();
});

describe('the spray', () => {
  it('keeps planting while held, and the whole hold is ONE undo entry', () => {
    vi.useFakeTimers();
    const { state, exec } = installMap();
    const ctx = ctxFor(state, exec);
    const tool = new MacroTool();
    tool.onActivate();

    tool.onPointerDown(cell(at(10, 10)), point({ x: 10, y: 10 }), ctx);
    const afterFirst = state.objects.size;
    expect(afterFirst).toBeGreaterThan(0);

    // The clock sprays under a resting pointer…
    vi.advanceTimersByTime(800);
    // …and a move far enough sprays without waiting.
    tool.onPointerMove(cell(at(20, 20)), point({ x: 20, y: 20 }), ctx);
    expect(state.objects.size).toBeGreaterThan(afterFirst);

    tool.onPointerUp(cell(at(20, 20)), point({ x: 20, y: 20 }), ctx);
    expect(exec.historyDepth(), 'the hold folds to one entry').toBe(1);

    exec.undo();
    expect(state.objects.size, 'one undo takes the whole gesture back').toBe(0);
  });

  it('stops with the tool: deactivation mid-hold folds and ends the clock', () => {
    vi.useFakeTimers();
    const { state, exec } = installMap();
    const ctx = ctxFor(state, exec);
    const tool = new MacroTool();
    tool.onActivate();
    tool.onPointerDown(cell(at(10, 10)), point({ x: 10, y: 10 }), ctx);
    tool.onDeactivate(ctx);
    const settled = state.objects.size;
    vi.advanceTimersByTime(2000);
    expect(state.objects.size, 'no burst after the tool was put away').toBe(settled);
    expect(exec.historyDepth()).toBe(1);
  });
});

describe('per-tier planting', () => {
  it('plants every terrace of a slope, each as its own run', () => {
    const { state, exec } = installMap();
    // A terraced cone: elevation rings 1..4 around the centre.
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
      const d = Math.max(Math.abs(x - 20), Math.abs(y - 20));
      const e = Math.max(0, 4 - Math.floor(d / 3));
      for (let k = 1; k <= e; k++) setTerrain(state, x, y, TerrainType.Mountain, k);
    }
    const ctx = { state, executor: exec, registry: exec.getRegistry() };
    const out = applyMacro(ctx, 'patch-tree', { seed: 5, at: at(26, 20), radius: 6 });
    expect(out.changes).toBeGreaterThan(0);
    const tiers = new Set([...state.objects.values()].map((o) => o.elevation));
    // The disc spans tiers 1..4; every one of them received its own stand.
    expect([...tiers].sort()).toEqual([1, 2, 3, 4]);
  });
});

const AT = { x: 20, y: 20 };
const RADIUS = 8;
/** Long enough to reach the top of the ladder and settle there. */
const BURSTS = 5;
/** The seed sweep the pooled probes run over. */
const SEEDS = [1, 7, 13, 29];

function setup(): EditContext {
  const state = makeState(40, 40);
  const executor = makeExecutor(state);
  return { state, executor, registry: executor.getRegistry() };
}

/** One hold at the aim point: `bursts` presses, each one step older. Threads `heldIds` as the
 *  planting spray does (`planting-spray.ts:burst`), since a burst ages only what its own hold planted. */
function hold(kit: EditContext, id: MacroId, bursts: number, seed = 1): void {
  const baseIds = new Set(kit.state.objects.keys());
  for (let k = 1; k <= bursts; k++) {
    const heldIds = [...kit.state.objects.keys()].filter((objId) => !baseIds.has(objId));
    applyMacro(kit, id, {
      seed: seed + k - 1, at: AT, radius: RADIUS, stage: k,
      ...(heldIds.length > 0 ? { heldIds } : {}),
    });
  }
  if (!kit.state.ignoreChunkLoad) {
    for (const chunk of getMapStats(kit.state).chunks.values()) expect(chunk.load).toBeLessThanOrEqual(CHUNK_LOAD_LIMIT);
  }
}

describe('a hold', () => {
  /**
   * Swept over 30 seeds per card. The grand species is reserved from the tier draw and a plant already
   * wearing it is never skipped, which makes one an upper bound.
   */
  it.each([
    ['patch-tree', 'on'], ['patch-flora', 'on'], ['patch-tree', 'off'], ['patch-flora', 'off'],
  ] as const)('%s: stands at most one grand specimen, and only at the oldest centre, with the load limit %s', (id, limit) => {
    const lead = id === 'patch-tree' ? ItemCategory.Tree : ItemCategory.Flora;
    const grand = successionPalette(lead)!.grand;
    const ringWidth = RADIUS / CLIMAX_STAGE;
    let stood = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const kit = setup();
      kit.state.ignoreChunkLoad = limit === 'off';
      hold(kit, id, BURSTS, seed);
      const specimens = [...kit.state.objects.values()].filter((o) => o.catalogId === grand);
      expect(specimens.length, `seed ${seed}: ${specimens.length} grand specimens`).toBeLessThanOrEqual(1);
      for (const s of specimens) {
        stood++;
        // A showpiece out among the rim pioneers reads as a stray.
        expect(Math.hypot(s.position.x - AT.x, s.position.y - AT.y), `seed ${seed}: the grand stands outside the climax ring`).toBeLessThan(ringWidth);
      }
    }
    // An upper bound nothing reaches proves nothing.
    expect(stood).toBeGreaterThan(10);
  });

  it('plants no tree on the flora-led card however long it is held', () => {
    for (const seed of SEEDS) {
      const kit = setup();
      hold(kit, 'patch-flora', BURSTS, seed);
      const trees = [...kit.state.objects.values()].filter((o) => categoryOf(o) === ItemCategory.Tree);
      expect(trees.length, `seed ${seed}: a held flora press grew a tree`).toBe(0);
      expect(kit.state.objects.size).toBeGreaterThan(0);
    }
  });

  it('keeps the tree-led card a stand of TREES as it ages', () => {
    for (const seed of SEEDS) {
      const kit = setup();
      hold(kit, 'patch-tree', BURSTS, seed);
      const objs = [...kit.state.objects.values()];
      const trees = objs.filter((o) => categoryOf(o) === ItemCategory.Tree).length;
      const flora = objs.filter((o) => categoryOf(o) === ItemCategory.Flora).length;
      expect(trees, `seed ${seed}: flora (${flora}) outgrew trees (${trees})`).toBeGreaterThan(flora);
    }
  });
});

/** The hold's ageing reaches only what it planted, and its growth folds to one entry. */
describe('the whole hold as one undo entry', () => {
  let state: GridState;
  let exec: CommandExecutor;
  // Reset per test: the burst's radius (`ctx.arming.brushSize + 3`) reads it live.
  let brushSize = 1;

  const ctxFor = (): HostedToolContext => makeToolCtx(state, exec, brushSize, { armedMacro: 'patch-flora' });

  beforeEach(() => {
    state = makeState(40, 40);
    exec = makeExecutor(state);
    brushSize = 1;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('grows its own stand, folded into one undo entry, and never touches a hand-placed plant standing where it grows', () => {
    const standing: PlacedObject = {
      id: 'hand-planted', catalogId: 'flower-daisy', position: { ...AT }, rotation: 0, elevation: 0,
    };
    expect(exec.execute(placeObjectCommand(standing)).success).toBe(true);
    const watermark = exec.historyDepth();

    const tool = new MacroTool();
    tool.onActivate();
    const ctx = ctxFor();
    tool.onPointerDown(cell(AT as MacroCoord), point({ x: AT.x, y: AT.y }), ctx);
    // Held in place long enough to climb the ladder, then released.
    vi.advanceTimersByTime(350 * BURSTS);
    tool.onPointerUp(cell(AT as MacroCoord), point({ x: AT.x, y: AT.y }), ctx);

    expect(state.objects.size, 'the hold grew nothing to fold').toBeGreaterThan(1);
    expect(exec.historyDepth(), 'the hold left more than one entry').toBe(watermark + 1);

    const hand = state.objects.get('hand-planted');
    expect(hand, 'the hold removed a hand-placed plant it never grew').toBeTruthy();
    expect(hand!.catalogId).toBe('flower-daisy');
  });

  /**
   * A burst far from the resting spot is a fresh press: `stage` resets and `anchorSeed` is recaptured.
   * A stale anchorSeed shows only through the composition (`patch.ts`), so the spots and the 11-tick
   * hold are chosen where the rest seed rolls no delight and the travel seed rolls a `fairy-ring`.
   */
  it("re-anchors on travel: the new spot draws its own fresh, unaged composition, not the rest point's", () => {
    const rest = { x: 10, y: 20 };
    const travel = { x: 30, y: 20 }; // far enough apart that the two radius-8 discs never touch
    brushSize = 5; // ctx.brushSize + 3 = 8

    const tool = new MacroTool();
    tool.onActivate();
    const ctx = ctxFor();
    tool.onPointerDown(cell(rest as MacroCoord), point({ x: rest.x, y: rest.y }), ctx);
    // Ages the rest point well past climax, and lands the seed the travel burst consumes on 13.
    vi.advanceTimersByTime(350 * 11);
    tool.onPointerMove(cell(travel as MacroCoord), point({ x: travel.x, y: travel.y }), ctx);
    tool.onPointerUp(cell(travel as MacroCoord), point({ x: travel.x, y: travel.y }), ctx);

    const shapeNear = (centre: { x: number; y: number }): string[] => [...state.objects.values()]
      .filter((o) => Math.hypot(o.position.x - centre.x, o.position.y - centre.y) < 9)
      .map((o) => `${o.catalogId}@${o.position.x},${o.position.y}`).sort();

    // A plain press at the travel spot with the seed the travel burst consumed.
    const fresh = setup();
    applyMacro(fresh, 'patch-flora', { seed: 13, at: travel as MacroCoord, radius: 8 });
    const freshShape = [...fresh.state.objects.values()]
      .map((o) => `${o.catalogId}@${o.position.x},${o.position.y}`).sort();
    expect(shapeNear(travel)).toEqual(freshShape);

    // A stale rest-point anchor seed produces a different composition from the travel point.
    const stale = setup();
    applyMacro(stale, 'patch-flora', { seed: 13, at: travel as MacroCoord, radius: 8, anchorSeed: 1 });
    const staleShape = [...stale.state.objects.values()]
      .map((o) => `${o.catalogId}@${o.position.x},${o.position.y}`).sort();
    expect(shapeNear(travel)).not.toEqual(staleShape);
  });

  /** Release clears the burst interval (`planting-spray.ts:finish`). */
  it('freezes on release: the clock sprays nothing once the pointer lifts', () => {
    const tool = new MacroTool();
    tool.onActivate();
    const ctx = ctxFor();
    tool.onPointerDown(cell(AT as MacroCoord), point({ x: AT.x, y: AT.y }), ctx);
    vi.advanceTimersByTime(350 * 2);
    tool.onPointerUp(cell(AT as MacroCoord), point({ x: AT.x, y: AT.y }), ctx);

    const watermark = exec.historyDepth();
    const objectCount = state.objects.size;
    vi.advanceTimersByTime(350 * 20);
    expect(exec.historyDepth(), 'a tick after release still sprayed').toBe(watermark);
    expect(state.objects.size, 'a tick after release still planted').toBe(objectCount);
  });
});
