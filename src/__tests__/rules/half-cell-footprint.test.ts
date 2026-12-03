/** A footprint with a half-cell side at the rule level: the flat trait reads the terrain cells it rests
 *  on, the coatings under it are the cells it covers, and its drawn cells tile it exactly. */
import { describe, expect, it } from 'vitest';
import { traitPlacementRule } from '../../rules/placement';
import { TerrainType } from '../../core/model/types';
import { makeState, placeCmd, setTerrain } from '../_support/map-state';
import { __setCatalogItem } from '../../state/catalog';
import { ItemCategory } from '../../config/catalog/categories';
import { bodyCells } from '../../core/grid/footprint';
import { HALF_GRID } from '../../core/game/profile';
import { coatingStripFor } from '../../tools/placement/coatings';

__setCatalogItem({
  id: 'test-half-bench', category: ItemCategory.Facility, name: { en: 'Half Bench' },
  width: 1.5, height: 1, loadValue: 0, rotatable: true, placementMode: 'point',
  traits: [{ type: 'flat' }, { type: 'halfStep' }],
});
__setCatalogItem({
  id: 'test-road', category: ItemCategory.Road, name: { en: 'Road' },
  width: 1, height: 1, loadValue: 0, rotatable: false, placementMode: 'brush',
  traits: [{ type: 'surfaceCoating' }],
});

const bench = (x: number, y: number, rotation: 0 | 90 = 0) =>
  placeCmd({ id: 'bench', catalogId: 'test-half-bench', position: { x, y }, rotation, elevation: 0 });

describe('a footprint with a half-cell side', () => {
  it('is judged flat on the terrain cells it rests on, whatever its anchor', () => {
    // Terrain cell k spans [k - 0.5, k + 0.5): [2, 3.5) rests on 2 and 3, [2.5, 4) on 3 and 4.
    const state = makeState();
    setTerrain(state, 4, 2, TerrainType.Water, 0);
    expect(traitPlacementRule.validate(bench(2, 2), state)).toEqual([]);
    expect(traitPlacementRule.validate(bench(2.5, 2), state).map((e) => e.message)).toEqual(['error.placement_not_flat']);
    setTerrain(state, 1, 2, TerrainType.Water, 0);
    // Water at cell 1 lies past [2.5, 4) as water at cell 4 lies past [2, 3.5).
    expect(traitPlacementRule.validate(bench(2.5, 2), state).flatMap((e) => e.cells.map(({ x, y }) => ({ x, y })))).toEqual([{ x: 4, y: 2 }]);
  });

  it('is drawn as the half-grid cells that tile it, and a whole one as unit squares', () => {
    expect(bodyCells({ x: 2.5, y: 1, w: 1.5, h: 1 })).toEqual(
      [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }].map((c) => ({ ...c, grid: HALF_GRID })),
    );
    expect(bodyCells({ x: 2.5, y: 1, w: 2, h: 1 })).toEqual([{ x: 2.5, y: 1 }, { x: 3.5, y: 1 }]);
  });

  it('strips the roads under every cell it covers, wholly or in part', () => {
    const state = makeState();
    for (const x of [1, 2, 3, 4]) state.objects.set(`road-${x}`, { id: `road-${x}`, catalogId: 'test-road', position: { x, y: 2 }, rotation: 0, elevation: 0 });
    const strip = (x: number) => coatingStripFor(state, bench(x, 2).object).map((o) => o.position.x).sort();
    expect(strip(2.5)).toEqual([2, 3]);
    expect(strip(2)).toEqual([2, 3]);
  });
});
