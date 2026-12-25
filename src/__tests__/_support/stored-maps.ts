/** Maps and their stored save texts for the tests of the map library and what writes to it. */
import { DEFAULT_MAP, getMapTemplate } from '../../config/maps';
import { bumpObjectsVersion } from '../../core/model/grid-model';
import { CellZone } from '../../core/game/zones';
import type { CommandExecutor } from '../../core/commands/command-executor';
import { createGridState } from '../../core/model/planet/template';
import { CommandType, TerrainType, type GridState } from '../../core/model/types';
import { buildSaveFile, serialize } from '../../io/save/json-codec';
import { encodeHistory } from '../../io/save/sections/history-codec';
import { encodeRecord } from '../../io/storage/record-codec';
import { mapFacts, type MapFacts } from '../../io/storage/maps/map-facts';
import { firstInland } from './legal-maps';
import { makeExecutor } from './map-state';

/** A map of the default planet with one mountain cell painted, titled `title`. */
export function workingMap(title = 'Harbour town'): GridState {
  const state = createGridState(DEFAULT_MAP);
  const { x, y } = firstInland(DEFAULT_MAP);
  state.cells[y]![x] = { zone: CellZone.Grass, terrain: { type: TerrainType.Mountain, elevation: 3 } };
  state.notes = { title };
  return state;
}

/** An executor over `state` that painted `steps` mountain cells, one undo step each. */
export function withUndoSteps(state: GridState, steps: number): CommandExecutor {
  const executor = makeExecutor(state);
  let laid = 0;
  for (let y = 0; y < DEFAULT_MAP.height && laid < steps; y++) {
    for (let x = 0; x < DEFAULT_MAP.width && laid < steps; x++) {
      if (DEFAULT_MAP.zones[y]?.[x] !== CellZone.Grass) continue;
      const before = executor.historyDepth();
      executor.execute({ type: CommandType.PaintTerrain, cells: [{ x, y }], terrainType: TerrainType.Mountain, elevation: 1 });
      if (executor.historyDepth() > before) laid++;
    }
  }
  if (laid < steps) throw new Error(`only ${laid} of ${steps} undo steps were laid`);
  return executor;
}

/** `state` as the autosave stores it, with `executor`'s undo steps when given. */
export function storedSave(state: GridState, executor?: CommandExecutor): string {
  const history = executor ? encodeHistory([...executor.getUndoEntries()], 60) : undefined;
  return encodeRecord(JSON.stringify({ ...buildSaveFile(state), autosave: 1, ...(history ? { history } : {}) }));
}

/** `state`'s facts as an entry made and last changed at `at`. */
export function entryAt(state: GridState, at: number): MapFacts & { createdAt: number; changedAt: number } {
  return { ...mapFacts(state), createdAt: at, changedAt: at };
}

/** The save text of a map of Taffeh with four road kinds stacked on each of twenty cells of open
 *  ground: every one is set aside as it loads, and its repair lands in many steps. */
export function stackedSave(): string {
  const roads = ['path-blue-board', 'path-cobblestone', 'path-green-board', 'path-park-stone'];
  const state = createGridState(getMapTemplate('tafa'));
  for (let i = 0; i < 4 * 20; i++) {
    const id = `stack-${i}`;
    state.objects.set(id, { id, catalogId: roads[i % 4]!, position: { x: 40 + Math.floor(i / 4), y: 40 }, rotation: 0, elevation: 0 });
  }
  bumpObjectsVersion(state);
  return serialize(state);
}
