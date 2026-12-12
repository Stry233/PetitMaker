import { afterEach, describe, expect, it } from 'vitest';
import { EventBus } from '../../../core/commands/event-bus';
import type { CommandExecutor } from '../../../core/commands/command-executor';
import { CommandType, TerrainType, type GridState } from '../../../core/model/types';
import { liveHistoryMark, liveMapAt } from '../../../editor/editing/rewind';
import { createDefaultRegistry } from '../../../rules/index';
import type { EditorEvents } from '../../../state/editing/events';
import { createExecutor } from '../../../state/executor';
import { makeState } from '../../_support/map-state';
import { resetStore, setStoreState } from '../../_support/store';

function openMap(): { state: GridState; executor: CommandExecutor } {
  const state = makeState(20, 20);
  const bus = new EventBus<EditorEvents>();
  const executor = createExecutor(state, createDefaultRegistry(), bus);
  setStoreState({ gridState: state, commandExecutor: executor, eventBus: bus });
  return { state, executor };
}

function raise(executor: CommandExecutor, x: number, y: number): void {
  const depth = executor.historyDepth();
  executor.execute({ type: CommandType.PaintTerrain, cells: [{ x, y }], terrainType: TerrainType.Mountain, elevation: 1 });
  expect(executor.historyDepth(), `the edit at ${x},${y} landed`).toBe(depth + 1);
}

const terrainAt = (state: GridState, x: number, y: number): unknown => structuredClone(state.cells[y]![x]!.terrain);

afterEach(() => resetStore());

describe('the map read back to an earlier point of its history', () => {
  it('[ASST-61] is the map as it stood at the mark, and the open map keeps the edits made since', () => {
    const { state, executor } = openMap();
    raise(executor, 5, 5);
    const untouched = terrainAt(state, 8, 8);
    const mark = liveHistoryMark()!;
    raise(executor, 8, 8);
    const raised = terrainAt(state, 8, 8);
    expect(raised).not.toEqual(untouched);

    const past = liveMapAt(mark)!;
    expect(terrainAt(past, 8, 8)).toEqual(untouched);
    expect(terrainAt(past, 5, 5)).toEqual(terrainAt(state, 5, 5));
    expect(terrainAt(state, 8, 8)).toEqual(raised);
    expect(past).not.toBe(state);
  });

  it('[ASST-61] is gone once the step under the mark is undone or another map is open', () => {
    const { executor } = openMap();
    raise(executor, 5, 5);
    const mark = liveHistoryMark()!;
    executor.undo();
    expect(liveMapAt(mark)).toBeNull();
    executor.redo();
    expect(liveMapAt(mark)).not.toBeNull();

    openMap();
    expect(liveMapAt(mark)).toBeNull();
  });
});
