/** The assistant reads an object's height where it stands, as the map shows it. */
import { describe, expect, it } from 'vitest';
import { objectLine } from '../../../../agent/tools/reading/serialize';
import { TerrainType, type PlacedObject } from '../../../../core/model/types';
import { makeState, setTerrain } from '../../../_support/map-state';

describe('the assistant\'s object lines', () => {
  it('give an object on the ground the height of the ground under it, not the height it recorded', () => {
    const state = makeState(20, 20);
    setTerrain(state, 9, 10, TerrainType.Mountain, 2);
    const lamp: PlacedObject = { id: 'lamp', catalogId: 'decoration-floradise-streetlamp', position: { x: 9.5, y: 10.5 }, rotation: 0, elevation: 2 };
    state.objects.set(lamp.id, lamp);
    expect(objectLine(state, lamp)).toContain(' elev=0');
  });
});
