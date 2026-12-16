/** What a cell shows once layers are hidden: water lies on one layer and hides with it. */
import { describe, expect, it } from 'vitest';
import { TerrainType, type GridState, type TerrainCell } from '../../../../core/model/types';
import { createGridState } from '../../../../core/model/planet/template';
import { getMapTemplate } from '../../../../config/maps';
import { cellRenderSpec, clampNeighbor } from '../../../../view/shared/terrain/layer-visibility';

const AT = { x: 40, y: 40 };

/** A map whose cell at `AT` holds `terrain`, bare ground everywhere else. */
function mapWith(terrain: TerrainCell): GridState {
  const state = createGridState(getMapTemplate(undefined));
  for (const row of state.cells) for (const cell of row) cell.terrain = null;
  state.cells[AT.y]![AT.x]!.terrain = terrain;
  return state;
}

/** The block the 2D view draws at `AT` with `hidden` layers hidden: its type and tier, or null for none. */
function drawn(state: GridState, hidden: number[]): { type: TerrainType; tier: number } | null {
  const base = cellRenderSpec(state, AT.x, AT.y, new Set(hidden))?.base;
  return base ? { type: base.type, tier: base.tier } : null;
}

describe('a cell under hidden layers', () => {
  const pond = (): GridState => mapWith({ type: TerrainType.Water, elevation: 3 });

  it('draws water on its own layer while that layer shows', () => {
    expect(drawn(pond(), [])).toEqual({ type: TerrainType.Water, tier: 3 });
    expect(drawn(pond(), [1])).toEqual({ type: TerrainType.Water, tier: 3 });
  });

  it('draws the ground under water whose layer is hidden, at the highest layer still shown', () => {
    expect(drawn(pond(), [3])).toEqual({ type: TerrainType.Mountain, tier: 2 });
    expect(drawn(pond(), [3, 2])).toEqual({ type: TerrainType.Mountain, tier: 1 });
  });

  it('draws nothing where only the ground is left under hidden water', () => {
    expect(drawn(pond(), [3, 2, 1])).toBeNull();
    expect(drawn(mapWith({ type: TerrainType.Water, elevation: 1 }), [1])).toBeNull();
  });

  it('keeps a mountain peeling to its highest shown layer', () => {
    const hill = mapWith({ type: TerrainType.Mountain, elevation: 3 });
    expect(drawn(hill, [3])).toEqual({ type: TerrainType.Mountain, tier: 2 });
  });

  it('gives both views the same cell: what a neighbour and the 3D mesh read', () => {
    const water: TerrainCell = { type: TerrainType.Water, elevation: 3 };
    expect(clampNeighbor(water, new Set([1]))).toBe(water);
    expect(clampNeighbor(water, new Set([3]))).toEqual({ type: TerrainType.Mountain, elevation: 2 });
    expect(clampNeighbor(water, new Set([3, 2, 1]))).toBeNull();
    expect(clampNeighbor({ type: TerrainType.Water, elevation: 0 }, new Set([0]))).toBeNull();
  });
});
