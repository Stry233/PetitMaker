/**
 * place_set names why a piece did not stand when the placement refuses the piece itself before any
 * rule runs. The composer draws only items the catalog offers, so the catalog here withholds one piece
 * from placement after the set was composed with it.
 */
import { describe, expect, it, vi } from 'vitest';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';
import { makeState } from '../../../_support/map-state';

const withheld = vi.hoisted(() => ({ id: '' }));
vi.mock('../../../../state/catalog/catalog', async (original) => {
  const catalog = await original<typeof import('../../../../state/catalog/catalog')>();
  return { ...catalog, getOfferedItem: (id: string) => (id === withheld.id ? undefined : catalog.getOfferedItem(id)) };
});

const DINING = { kind: 'dining', x1: 4, y1: 4, x2: 15, y2: 11, facing: 'south', theme: 'cafe' };

function world() {
  const state = makeState(40, 24);
  const exec = createExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  return { state, deps };
}

describe('place_set', () => {
  it('[ASST-46] names the placement\'s own refusal of a piece instead of an unknown cause', async () => {
    const first = world();
    const whole = await executeToolCall({ id: 't1', name: 'place_set', input: DINING }, first.deps);
    expect(whole.isError, whole.content).toBe(false);
    const parasol = [...first.state.objects.values()].find((o) => getCatalogItem(o.catalogId)?.furnishing?.part === 'parasol');
    expect(parasol, whole.content).toBeDefined();
    withheld.id = parasol!.catalogId;
    const { state, deps } = world();
    const done = await executeToolCall({ id: 't2', name: 'place_set', input: DINING }, deps);
    expect(done.isError, done.content).toBe(false);
    expect([...state.objects.values()].map((o) => o.catalogId)).not.toContain(parasol!.catalogId);
    expect(done.content).toContain(`unknown catalogId "${parasol!.catalogId}"`);
    expect(done.content).not.toContain('could not be found');
  });
});
