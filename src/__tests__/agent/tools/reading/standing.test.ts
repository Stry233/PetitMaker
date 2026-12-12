/**
 * What the assistant is told of a map before it plans: the landmarks the map lays, by the names the
 * user sees and never their object ids, with how the ground meets them, and what already stands in
 * and beside the area an order names.
 */
import { describe, expect, it } from 'vitest';
import { TerrainType, type GridState } from '../../../../core/model/types';
import { terrainCellsUnder } from '../../../../core/grid/footprint';
import { ANCHOR_LANDMARK } from '../../../../core/game/profile';
import { buildMapContext, executeToolCall, type AgentToolDeps } from '../../../../agent/tools';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { makeState, setTerrain } from '../../../_support/map-state';

const ANCHOR = ANCHOR_LANDMARK!.id;

/** A map whose anchor landmark covers (20,20)-(29,31) on ground one level above the rest. */
function withLandmark(): GridState {
  const state = makeState(64, 64);
  for (const t of terrainCellsUnder({ x: 20, y: 20, w: 10, h: 12 })) setTerrain(state, t.x, t.y, TerrainType.Mountain, 1);
  state.objects.set(ANCHOR, { id: ANCHOR, catalogId: ANCHOR, position: { x: 20, y: 20 }, width: 10, height: 12, rotation: 0, elevation: 0, locked: true });
  return state;
}

const cells = (x1: number, y1: number, x2: number, y2: number): { x: number; y: number }[] => {
  const out: { x: number; y: number }[] = [];
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) out.push({ x, y });
  return out;
};

const context = (state: GridState, region: { x: number; y: number }[], language = 'en'): string =>
  buildMapContext(state, region, { getState: () => state, getRegion: () => region, interfaceLanguage: () => language } as unknown as AgentToolDeps);

describe('what stands on the map before a job plans', () => {
  it('names a landmark as the user knows it, with its cells, its level and the ground about it', () => {
    const said = context(withLandmark(), cells(16, 32, 34, 46), 'zh');
    expect(said).toContain('Neighbor Center (友邻中心 to the user): 10x12 over (20,20)-(29,31) on level 1');
    expect(said).toContain("against your area's north side");
    expect(said).toContain('the ground about it is 1 level lower behind a step one cell wide on every side; stair(ledge) on that step sets the stair that leads onto it');
    expect(said).not.toContain(ANCHOR);
  });

  it('tells an order whose area holds or adjoins a landmark to build about it, and no other order', () => {
    const state = withLandmark();
    expect(context(state, cells(16, 32, 34, 46))).toContain('Your area lies against the Neighbor Center, so the place is built about it');
    expect(context(state, cells(14, 14, 40, 40))).toContain('Your area holds the Neighbor Center, so the place is built about it');
    const far = context(state, cells(44, 44, 60, 60));
    expect(far).toContain('Neighbor Center');
    expect(far).not.toContain('built about it');
    expect(context(state, [])).toContain('A place that reaches or adjoins one is built about it');
  });

  it('says that nothing can be built over a landmark, in the rule\'s own words', () => {
    expect(context(withLandmark(), [])).toContain('it cannot be moved or removed, and nothing can be built over it');
  });

  it('says so where nothing else stands, and nothing of landmarks on a map without one', () => {
    expect(context(withLandmark(), cells(44, 44, 60, 60))).toContain('Nothing else stands in or beside your area.');
    const bare = context(makeState(32, 32), []);
    expect(bare).toContain('Nothing else stands on the map.');
    expect(bare).not.toContain('Fixed landmarks');
  });

  it('scores no map down for the ground its landmark stands on, and asks for no ramp to it', async () => {
    const state = withLandmark();
    const exec = createExecutor(state, createDefaultRegistry());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const card = (await executeToolCall({ id: 't1', name: 'evaluate_map', input: {} }, deps)).content;
    expect(card).toContain('connectivity: 10/10');
    expect(card).not.toContain('cut off');
  });
});
