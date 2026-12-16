/**
 * Where a fence stands: on the sides of a home or a fenced ground that open level ground lies beyond, along the
 * sides a script names, with the fence's gate where a path crosses it. Each runs through the tool the assistant calls.
 */
import { describe, expect } from 'vitest';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor as createCommandExecutor } from '../../../state/executor';
import { createExecutor } from '../../../agent/exec/executor';
import type { AgentToolDeps } from '../../../agent/tools';
import { drawShortlist } from '../../../agent/tools/reading/shortlist';
import { findTrait, hasTrait, joinFamily } from '../../../core/model/catalog/traits';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { TerrainType, type GridState } from '../../../core/model/types';
import { getCatalogItem, getPlaceableWhere } from '../../../state/catalog/catalog';
import { makeState, setTerrain } from '../../_support/map-state';
import { spec } from '../../_support/spec';

interface Box { x1: number; y1: number; x2: number; y2: number }

function stream(seed: number): () => number {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
}

function world(box: Box, prepare?: (state: GridState) => void, shortlist?: AgentToolDeps['shortlist']) {
  const state = makeState(64, 64);
  prepare?.(state);
  const commands = createCommandExecutor(state, createDefaultRegistry());
  const region: { x: number; y: number }[] = [];
  for (let y = box.y1; y <= box.y2; y++) for (let x = box.x1; x <= box.x2; x++) region.push({ x, y });
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => commands, getRegion: () => region, interfaceLanguage: () => 'en', shortlist };
  const agent = createExecutor(deps);
  let n = 0;
  const run = async (code: string) => agent.execute({ name: 'run_script', args: { code }, callId: `t${n++}` } as never);
  /** The cells that hold a piece of a fence's run: the fence itself or its gate. */
  const fenced = (): { x: number; y: number; gate: boolean }[] => [...state.objects.values()].flatMap((o) => {
    const item = getCatalogItem(o.catalogId);
    return joinFamily(item) ? [{ x: Math.floor(o.position.x), y: Math.floor(o.position.y), gate: hasTrait(item!, 'joinsAtEnds') }] : [];
  });
  const paved = (x: number, y: number): boolean => [...state.objects.values()].some((o) => getCatalogItem(o.catalogId)?.category === 'road' && o.position.x === x && o.position.y === y);
  return { run, fenced, paved };
}

describe('where a fence stands', () => {
  spec('ASST-99', 'a home is fenced on the sides open level ground lies beyond, and not where a step closes it', async () => {
    const box = { x1: 10, y1: 10, x2: 43, y2: 36 };
    // Ground one level up along the whole east side of the selection.
    const w = world(box, (state) => { for (const t of terrainCellsUnder({ x: 44, y: 6, w: 8, h: 36 })) setTerrain(state, t.x, t.y, TerrainType.Mountain, 1); });
    const done = await w.run('const id = find("cabin")[0].id; print(home(region, id).text);');
    expect(done.isError, done.content).toBe(false);
    const fence = w.fenced();
    expect(fence.filter((c) => c.x === box.x2 && c.y > box.y1 && c.y < box.y2)).toEqual([]);
    expect(fence.filter((c) => c.x === box.x1).length).toBeGreaterThan(5);
  });

  spec('ASST-99', 'a fence asked along one side is a line on that side alone', async () => {
    const w = world({ x1: 8, y1: 8, x2: 40, y2: 40 });
    const done = await w.run('print(hedge(R(12, 12, 30, 30), { sides: ["north"] }).text);');
    expect(done.isError, done.content).toBe(false);
    const fence = w.fenced();
    expect(fence.length).toBeGreaterThan(10);
    expect(fence.every((c) => c.y === 12)).toBe(true);
  });

  spec('ASST-99', "a path that crosses a fence passes through the fence's gate where it has one", async () => {
    const gate = getPlaceableWhere((i) => hasTrait(i, 'joinsAtEnds'))[0]!;
    const fenceId = findTrait(gate, 'joinsAtEnds')!.item;
    const shortlist = { ...drawShortlist(stream(2), 400), edge: fenceId };
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 }, undefined, shortlist);
    const done = await w.run('pave(R(19, 20, 21, 30)); print(hedge(region).text);');
    expect(done.isError, done.content).toBe(false);
    const crossing = w.fenced().filter((c) => c.y === 30 && c.x >= 19 && c.x <= 21);
    expect(crossing).toEqual([{ x: 19, y: 30, gate: true }]);
    expect(w.fenced().filter((c) => c.y === 30 && !c.gate).length).toBeGreaterThan(10);
    // The path runs on under the gate.
    expect(w.paved(19, 30) && w.paved(20, 30) && w.paved(21, 30)).toBe(true);
  });

  spec('ASST-99', 'a job is given a fence and a second kind for lines along water and platforms', () => {
    const drawn = drawShortlist(stream(4), 400);
    expect(drawn.edge).toBeDefined();
    expect(drawn.rail).toBeDefined();
    expect(drawn.rail).not.toBe(drawn.edge);
  });
});
