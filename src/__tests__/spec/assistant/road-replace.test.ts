/**
 * Paving over a road of another material: the brush lays the new tile in the old one's place
 * (EDIT-33), and the assistant's road and its single placement do the same instead of refusing the
 * overlap, while a refused tile leaves the old road standing.
 */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { roadLookup } from '../../../state/objects/object-index';
import { makeState } from '../../_support/map-state';

const DIRT = 'path-overgrown-dirt';
const BOARD = 'path-blue-board';

function open() {
  const state = makeState(40, 30);
  const exec = createExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  const run = (name: string, input: Record<string, unknown>) => executeToolCall({ id: 't', name, input }, deps);
  const paving = (x: number, y: number) => roadLookup(state)(x, y)?.catalogId ?? null;
  return { run, paving };
}

describe('paving over a road of another material', () => {
  spec('EDIT-33', 'the assistant\'s road replaces the tiles of another material beneath it', async () => {
    const { run, paving } = open();
    expect((await run('build_road', { catalogId: DIRT, x1: 10, y1: 10, x2: 14, y2: 10, smooth: 'off' })).content).toMatch(/Laid 5\/5/);
    const r = await run('build_road', { catalogId: BOARD, x1: 10, y1: 10, x2: 14, y2: 10, smooth: 'off' });
    expect(r.content).toMatch(/Laid 5\/5/);
    for (let x = 10; x <= 14; x++) expect(paving(x, 10)).toBe(BOARD);
  });

  spec('EDIT-33', 'one road tile the assistant places replaces the tile of another material under it', async () => {
    const { run, paving } = open();
    await run('build_road', { catalogId: DIRT, x1: 10, y1: 10, x2: 14, y2: 10, smooth: 'off' });
    const r = await run('place_object', { catalogId: BOARD, x: 12, y: 10 });
    expect(r.isError, r.content).toBe(false);
    expect(paving(12, 10)).toBe(BOARD);
    expect([paving(11, 10), paving(13, 10)]).toEqual([DIRT, DIRT]);
  });
});
