import { describe, expect, it } from 'vitest';
import { TerrainType, type GridState, type PlacedObject } from '../../../core/model/types';
import { getCell } from '../../../core/model/grid-model';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { keepingForecourts, lacksForecourt } from '../../../tools/placement/forecourt';
import { eraseCmd, makeExecutor, makeState, paintCmd, placeCmd, setTerrain } from '../../_support/map-state';

const CABIN = 'building-forest-cabin';
// Five cells deep with its door on the +y side, so its forecourt begins at y = 17.
const cabin = (): PlacedObject => ({ id: 'cabin', catalogId: CABIN, position: { x: 12, y: 12 }, rotation: 0, elevation: 1 });

/** A 32 by 32 map of layer-1 ground with the cabin on it, bare from terrain row `ledge` on. */
function plateauWithCabin(ledge = 32) {
  const state: GridState = makeState(32, 32);
  for (let y = 0; y < ledge; y++) for (let x = 0; x < 32; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
  const executor = makeExecutor(state);
  expect(executor.execute(placeCmd(cabin())).success, 'the rules take the house').toBe(true);
  return { state, executor, sink: keepingForecourts(state, (cmd) => executor.execute(cmd)) };
}

// A cell behind the house and one at its far corner: neither is part of any forecourt.
const BEHIND = { x: 8, y: 12 };
const FAR_CORNER = { x: 9, y: 9 };
// The row a cell past the door side, inside the forecourt and past the footprint the rules guard.
const BEFORE_DOOR = { x: 14, y: 18 };

describe('the command sink automatic builders write terrain through', () => {
  it('refuses an edit that takes a standing house\'s forecourt away, and no other', () => {
    const { state, sink } = plateauWithCabin();
    expect(lacksForecourt(state, cabin(), getCatalogItem(CABIN)!)).toBe(false);

    expect(sink(paintCmd([BEHIND], TerrainType.Mountain, 2)).success).toBe(true);
    expect(sink(paintCmd([BEFORE_DOOR], TerrainType.Mountain, 2))).toEqual({ success: false, errors: [] });
    expect(sink(eraseCmd([BEFORE_DOOR]))).toEqual({ success: false, errors: [] });
    expect(getCell(state.cells, BEFORE_DOOR.x, BEFORE_DOOR.y)!.terrain?.elevation).toBe(1);
    expect(lacksForecourt(state, cabin(), getCatalogItem(CABIN)!)).toBe(false);

    // The rules alone take the same edit, as a hand edit goes.
    const byHand = plateauWithCabin();
    expect(byHand.executor.execute(paintCmd([BEFORE_DOOR], TerrainType.Mountain, 2)).success).toBe(true);
  });

  it('lets edits through beside a house that already stands without a forecourt', () => {
    // A ledge half a cell past the door side: legal by hand, and no forecourt.
    const { state, sink } = plateauWithCabin(18);
    expect(lacksForecourt(state, cabin(), getCatalogItem(CABIN)!)).toBe(true);

    expect(sink(paintCmd([BEHIND], TerrainType.Mountain, 2)).success).toBe(true);
    expect(sink(eraseCmd([FAR_CORNER])).success).toBe(true);
    expect(getCell(state.cells, BEHIND.x, BEHIND.y)!.terrain?.elevation).toBe(2);
    expect(getCell(state.cells, FAR_CORNER.x, FAR_CORNER.y)!.terrain).toBeNull();
  });

  it('lets an edit through before the door of a house whose forecourt a hand edit already took', () => {
    const { state, executor, sink } = plateauWithCabin();
    expect(executor.execute(paintCmd([BEFORE_DOOR], TerrainType.Mountain, 2)).success).toBe(true);
    expect(lacksForecourt(state, cabin(), getCatalogItem(CABIN)!)).toBe(true);

    expect(sink(paintCmd([{ x: 15, y: 18 }], TerrainType.Mountain, 2)).success).toBe(true);
    expect(sink(paintCmd([BEHIND], TerrainType.Mountain, 2)).success).toBe(true);
  });
});
