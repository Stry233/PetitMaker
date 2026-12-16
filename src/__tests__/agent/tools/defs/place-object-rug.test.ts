/**
 * A rug placed with place_object with nothing standing on it is answered with where a rug lies, under
 * the table or seat group it floors; a rug laid under furniture already standing is not.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { getAllItems } from '../../../../state/catalog/catalog';
import { isRug } from '../../../../core/model/catalog/traits';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';
import { makeState } from '../../../_support/map-state';

const call = (name: string, input: Record<string, unknown>) => ({ id: 't1', name, input });
const RUG = getAllItems().find((i) => isRug(i) && !i.disabled && Number.isInteger(i.width) && Number.isInteger(i.height) && i.width >= 2 && i.height >= 2)!;
const TABLE = getAllItems().find((i) => i.furnishing?.part === 'table' && !i.disabled && i.width === 1 && i.height === 1)!;

function world() {
  const state = makeState(30, 20);
  const exec = createExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  return { state, deps };
}

describe('place_object with a rug', () => {
  it('says a rug lies under a table or seat group where nothing stands on it', async () => {
    const { deps } = world();
    const done = await executeToolCall(call('place_object', { catalogId: RUG.id, x: 5, y: 5 }), deps);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toMatch(/Nothing stands on this rug/);
  });

  it('says nothing of it where the rug is laid under a standing table', async () => {
    const { deps } = world();
    const table = await executeToolCall(call('place_object', { catalogId: TABLE.id, x: 6, y: 6 }), deps);
    expect(table.isError, table.content).toBe(false);
    const done = await executeToolCall(call('place_object', { catalogId: RUG.id, x: 5, y: 5 }), deps);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).not.toMatch(/Nothing stands on this rug/);
  });
});
