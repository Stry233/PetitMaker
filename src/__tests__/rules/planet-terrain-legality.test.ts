import { describe, expect, it } from 'vitest';
import { getMapTemplate } from '../../config/maps';
import { baseTerrain, createGridState } from '../../core/model/planet/template';
import { encodePlanetTerrain } from '../../core/model/terrain-text';
import { TerrainType, type MapTemplate } from '../../core/model/types';
import { illegalTerrain } from '../../rules/legality';
import { createDefaultRegistry } from '../../rules/index';

const hexia = getMapTemplate('hexia');
/** A layer-3 mountain on the grass at (15, 60), whose left neighbour is the shore rim: a paint there
 *  bleeds half a cell onto the rim, which the rules refuse. */
const AT = { x: 15, y: 60 };
const EDGE = { type: TerrainType.Mountain, elevation: 2 } as const;

function planetWith(cell: typeof EDGE): MapTemplate {
  const plane = [...baseTerrain(hexia)];
  plane[AT.y * hexia.width + AT.x] = cell;
  return { ...hexia, cells: encodePlanetTerrain(plane) };
}

describe('a planet\'s own terrain under the rules', () => {
  it('is never among the cells the rules refuse where they stand', () => {
    const state = createGridState(planetWith(EDGE), 'original');
    expect(illegalTerrain(state, createDefaultRegistry())).not.toContainEqual(AT);
  });

  it('is judged on a planet that does not hold it', () => {
    const state = createGridState(hexia);
    state.cells[AT.y]![AT.x]!.terrain = { ...EDGE };
    expect(illegalTerrain(state, createDefaultRegistry())).toContainEqual(AT);
  });
});
