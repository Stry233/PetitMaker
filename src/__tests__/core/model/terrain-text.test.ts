import { describe, expect, it } from 'vitest';
import { decodePlanetTerrain, encodePlanetTerrain } from '../../../core/model/terrain-text';
import { TerrainType, type PlanetTerrain } from '../../../core/model/types';

describe('a planet\'s terrain as map cell text', () => {
  it('writes a plane as run-length tokens and reads it back cell for cell', () => {
    const plane: PlanetTerrain = [null, null, { type: TerrainType.Mountain, elevation: 2 },
      { type: TerrainType.Water, elevation: 1, corners: ['tri-SE', 'square', 'square', 'square'] },
      { type: TerrainType.Mountain, elevation: 3, patchOnly: true, patchBase: 2, corners: ['square', 'tri-NE', 'square', 'square'] }];
    const text = encodePlanetTerrain(plane);
    expect(text).toBe('2*_,t1:2,t2:1:4SSS,t1:3:S2SS:P:B2');
    expect(decodePlanetTerrain(text, 5)).toEqual(plane);
  });

  it('refuses text that holds more or fewer cells than asked, or a token it cannot read', () => {
    expect(() => decodePlanetTerrain('3*_', 2)).toThrow();
    expect(() => decodePlanetTerrain('_', 2)).toThrow();
    expect(() => decodePlanetTerrain('_,t1:99', 2)).toThrow();
  });
});
