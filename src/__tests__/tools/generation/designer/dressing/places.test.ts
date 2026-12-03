// A block's furnished place stands on the ground the water left its lot, not only on the site planned
// before the water was cut.
import { describe, expect, it } from 'vitest';
import { makeExecutor, makeState, setTerrain } from '../../../../_support/map-state';
import { TerrainType } from '../../../../../core/model/types';
import { rectsOverlap, type Rect } from '../../../../../core/grid/rect';
import { objectRect } from '../../../../../state/object-geometry';
import { makeCtx } from '../../../../../tools/placement/object';
import { setLaying } from '../../../../../tools/generation/designer/dressing/lay-set';
import { furnishPlaces } from '../../../../../tools/generation/designer/dressing/places';

describe('a furnished place', () => {
  it('[GEN-26] stands on the dry ground of its lot when the water floods the site planned for it', () => {
    const state = makeState(48, 40);
    const exec = makeExecutor(state);
    const place = makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 7);
    const site: Rect = { x: 18, y: 24, w: 12, h: 8 };
    for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) setTerrain(state, x, y, TerrainType.Water, 0);
    const { width: W, height: H } = state.template;
    const dry = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && state.cells[y]![x]!.terrain?.type !== TerrainType.Water;
    const laid = furnishPlaces(setLaying(place), [{
      regionId: 'cafe', kind: 'dining', themes: ['cafe'],
      site: { rect: site, band: { x: 4, y: 12, w: 40, h: 20 }, opens: 'south' },
    }], dry, () => 0, 7);
    expect(laid).toHaveLength(1);
    const pieces = [...state.objects.values()];
    expect(pieces.length).toBeGreaterThan(2);
    for (const o of pieces) expect(rectsOverlap(objectRect(o), site), o.catalogId).toBe(false);
  });
});
