/**
 * The macros hold what a press promises: never quietly empty, never destroying what a person built,
 * and one undo entry each.
 *
 * One fixture: a terraced cone near the west shore with flat grass east of it. A stream runs from the
 * cone's flank to the flat, since water has to fall from somewhere; everything else aims at the flat.
 */
import { placeObjectCommand } from '../../../core/model/command-build';
import { makeToolCtx } from '../../_support/tool-ctx';
import { describe, expect, it, vi } from 'vitest';
import { CommandExecutor } from '../../../core/commands/command-executor';
import { createDefaultTerrainCell } from '../../../core/model/grid-model';
import { TerrainType, type GridState, type MacroCoord, type PlacedObject } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import { generateObjectId } from '../../../core/model/object-id';
import { applyMacro, type MacroId, type MacroOpts } from '../../../tools/macros';
import { MacroTool } from '../../../tools/pointer/macros/macro-tool';
import type { EditContext } from '../../../core/commands/edit-context';
import { makeState, makeExecutor } from '../../_support/map-state';
import { cell, point } from '../../_support/grid';

/** The macros that build in a disc around the aim point. `roads` works over the whole region;
 *  `road-link` and `stream` take a point pair and no seed, since the same taps must lay the same
 *  course (`roads/road-acceptance.test.ts`, `landforms.test.ts`). */
const AIMED: MacroId[] = ['raise', 'patch-tree', 'patch-flora'];
const EVERY: MacroId[] = ['raise', 'stream', 'road-link', 'roads', 'patch-tree', 'patch-flora'];

const SIZE = 40;
/** Sea all the way round, so a course has a coast to reach. */
const SHORE = 3;
/** The relief, west of centre so its flank is a short walk from the shore. */
const CONE = { at: { x: 14, y: 20 }, radius: 6, peak: 6 };
/** Tier 2 on the cone's western flank. */
const FLANK: MacroCoord = { x: 10, y: 20 };
/** Open grass east of the cone, well clear of its radius (cone spans x in [8,20]). */
const FLAT: MacroCoord = { x: 24, y: 20 };
/** road-link's source: the same open column as `FLAT`, far enough north for a real route. */
const ROAD_FROM: MacroCoord = { x: 24, y: 10 };
const AIM: Record<MacroId, MacroCoord> = {
  raise: FLAT, 'patch-tree': FLAT, 'patch-flora': FLAT, roads: FLAT, stream: FLAT, 'road-link': FLAT,
};
/** The point-pair macros' first tap, alongside `AIM`: absent for every other id. */
const FROM: Partial<Record<MacroId, MacroCoord>> = { 'road-link': ROAD_FROM, stream: FLANK };
const RADIUS = 5;

/** `AIM` and `radius`, plus `from` for the point-pair macros. */
function macroOpts(id: MacroId, seed: number, radius = RADIUS): MacroOpts {
  return { seed, at: AIM[id], radius, ...(FROM[id] ? { from: FROM[id] } : {}) };
}

interface Kit extends EditContext { executor: CommandExecutor }

function makeKit(): Kit {
  const state = makeState(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (x < SHORE || y < SHORE || x >= SIZE - SHORE || y >= SIZE - SHORE) state.cells[y]![x]!.zone = CellZone.Void;
    }
  }
  raiseCone(state, CONE.at, CONE.radius, CONE.peak);
  const executor = makeExecutor(state);
  return { state, executor, registry: executor.getRegistry() };
}

/** A wedding cake written straight into the cells: one tier per ring, so V-MTN-03 holds without
 *  the executor. */
function raiseCone(state: GridState, at: MacroCoord, radius: number, peak: number): void {
  for (let y = at.y - radius; y <= at.y + radius; y++) {
    for (let x = at.x - radius; x <= at.x + radius; x++) {
      const cell = state.cells[y]?.[x];
      if (!cell || cell.zone !== CellZone.Grass) continue;
      const tier = peak - Math.max(Math.abs(x - at.x), Math.abs(y - at.y));
      if (tier <= 0) continue;
      cell.terrain = createDefaultTerrainCell(TerrainType.Mountain, Math.max(tier, cell.terrain?.elevation ?? 0));
    }
  }
}

function place(kit: Kit, catalogId: string, x: number, y: number): string | null {
  const obj: PlacedObject = { id: generateObjectId(), catalogId, position: { x, y }, rotation: 0, elevation: 0 };
  return kit.executor.execute(placeObjectCommand(obj)).success ? obj.id : null;
}

/** The fixture with work already standing on it: two buildings out on the flat for the router to
 *  connect, and two trees inside the aim disc for a macro to leave alone. */
function populatedKit(): { kit: Kit; mine: string[] } {
  const kit = makeKit();
  const mine = [
    place(kit, 'building-myhouse', 10, 30),
    place(kit, 'other-medium-trading-rack', 28, 30),
    place(kit, 'tree-appletree', 22, 18),
    place(kit, 'tree-appletree', 26, 22),
  ].filter((id): id is string => id !== null);
  expect(mine).toHaveLength(4);
  return { kit, mine };
}

/** Terrain and objects with ids, which is what an undo has to put back exactly. */
function gridSnapshot(state: GridState): string {
  return JSON.stringify({ cells: state.cells, objects: [...state.objects.entries()] });
}

describe('a macro is not a gimmick', () => {

  it.each(EVERY)('%s is never silently empty', (id) => {
    const { kit } = populatedKit();
    const out = applyMacro(kit, id, macroOpts(id, 3));
    if (out.changes === 0) {
      expect(out.reason, `${id} did nothing and said nothing`).toBeTruthy();
      expect(out.reason!.length, `${id}'s reason is not a sentence`).toBeGreaterThan(12);
    } else {
      expect(out.changes).toBeGreaterThan(0);
    }
  });

  it.each(AIMED)('%s does not destroy what a person built', (id) => {
    const { kit, mine } = populatedKit();
    applyMacro(kit, id, { seed: 3, at: AIM[id], radius: RADIUS });
    for (const objectId of mine) expect(kit.state.objects.has(objectId), `${id} removed hand-placed work`).toBe(true);
  });

  it('road-link does not destroy what a person built', () => {
    const { kit, mine } = populatedKit();
    applyMacro(kit, 'road-link', macroOpts('road-link', 3));
    for (const objectId of mine) expect(kit.state.objects.has(objectId), 'road-link removed hand-placed work').toBe(true);
  });

  /** Ageing through a held press's bursts leaves hand-placed plants in the disc alone too. */
  it.each(['patch-tree', 'patch-flora'] as const)('%s: a held press does not destroy what a person built', (id) => {
    const kit = makeKit();
    const at = AIM[id];
    const hand = [
      place(kit, 'tree-appletree', at.x + 2, at.y),
      place(kit, 'flower-daisy', at.x - 2, at.y),
    ].filter((objectId): objectId is string => objectId !== null);
    expect(hand).toHaveLength(2);

    vi.useFakeTimers();
    try {
      const tool = new MacroTool();
      tool.onActivate();
      const ctx = makeToolCtx(kit.state, kit.executor, RADIUS - 3, { armedMacro: id });
      tool.onPointerDown(cell(at as MacroCoord), point({ x: at.x, y: at.y }), ctx);
      // Enough bursts to climb the succession ladder.
      vi.advanceTimersByTime(350 * 5);
      tool.onPointerUp(cell(at as MacroCoord), point({ x: at.x, y: at.y }), ctx);
    } finally {
      vi.useRealTimers();
    }

    for (const objectId of hand) {
      expect(kit.state.objects.has(objectId), `${id} held press removed hand-placed work`).toBe(true);
    }
  });

  it.each(EVERY)('%s is one undo entry', (id) => {
    const { kit } = populatedKit();
    const before = gridSnapshot(kit.state);
    const depth = kit.executor.historyDepth();

    const out = applyMacro(kit, id, macroOpts(id, 3));
    expect(kit.executor.historyDepth(), `${id} landed as more than one entry`).toBeLessThanOrEqual(depth + 1);
    if (out.changes === 0) return;

    kit.executor.undo();
    expect(gridSnapshot(kit.state)).toBe(before);
  });
});
