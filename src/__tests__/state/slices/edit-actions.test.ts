/** The edit slice's policies that ride inside one update: the session's modes, a floor press leaving
 *  annotate, a region request moving the tool it does not offer, and the road families' memory. */
import { describe, it, expect, beforeEach } from 'vitest';
import { useEditorStore } from '../../../state/store';
import { resetStore, setStoreState } from '../../_support/store';
import { getRoadMaterials } from '../../../state/catalog/catalog';
import { roadFamilyOf } from '../../../state/slices/edit';

const s = () => useEditorStore.getState();

beforeEach(resetStore);

describe('the road families', () => {
  const [firstRoad, road] = getRoadMaterials().map((item) => item.id);
  const [firstPrint, print] = getRoadMaterials(true).map((item) => item.id);

  it('[EDIT-82] switch to the other family\'s first material until one was laid there, then to the one last laid', () => {
    expect([s().tileMaterial, roadFamilyOf(s())]).toEqual([firstRoad, 'roads']);
    s().switchRoadFamily();
    expect([s().tileMaterial, roadFamilyOf(s()), s().tileMaterialPicked]).toEqual([firstPrint, 'prints', true]);
    s().setTileMaterial(print!);
    s().switchRoadFamily();
    expect(s().tileMaterial).toBe(firstRoad);
    s().setTileMaterial(road!);
    s().switchRoadFamily('prints');
    expect(s().tileMaterial).toBe(print);
    s().switchRoadFamily('prints');
    expect(s().tileMaterial, 'the family already laid changes nothing').toBe(print);
    s().switchRoadFamily('roads');
    expect(s().tileMaterial).toBe(road);
  });

  it('[EDIT-82] keep a material armed without the setter for the way back, and remember across another surface', () => {
    setStoreState({ tileMaterial: road! });
    s().switchRoadFamily();
    s().setTileMaterial(print!);
    s().setEditMode({ mode: 'mountain' });
    s().setEditMode({ mode: 'road' });
    s().switchRoadFamily();
    expect(s().tileMaterial).toBe(road);
    s().switchRoadFamily();
    expect(s().tileMaterial).toBe(print);
  });
});
