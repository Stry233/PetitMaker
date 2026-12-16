// The main roads' kerbs take benches and lamps, mirrored across the street and turned to face it.
import { describe, expect, it } from 'vitest';
import { makeExecutor, makeState } from '../../../../../_support/map-state';
import { ItemCategory } from '../../../../../../config/catalog/categories';
import { getCatalogByCategory, getCatalogItem } from '../../../../../../state/catalog/catalog';
import { makeCtx, tryPlace } from '../../../../../../tools/placement/object';
import { setLaying } from '../../../../../../tools/generation/designer/dressing/furniture/lay-set';
import { furnishMainRoads } from '../../../../../../tools/generation/designer/dressing/furniture/promenade';

describe('a main road', () => {
  it('[GEN-30] takes benches and lamps on both kerbs, each kerb the mirror of the other, facing the street', () => {
    const state = makeState(60, 30);
    const exec = makeExecutor(state);
    const place = makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 3);
    const road = getCatalogByCategory(ItemCategory.Road)[0]!.id;
    const W = state.template.width;
    const mainRoads = new Set<number>();
    for (let y = 14; y < 16; y++) for (let x = 0; x < W; x++) if (tryPlace(place, road, x, y)) mainRoads.add(y * W + x);
    const open = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < 30 && !place.roads.has(y * W + x);
    const beats = furnishMainRoads(setLaying(place), open, () => 0, { cells: mainRoads, hub: { x: 30, y: 10 } }, 3);
    const pieces = [...state.objects.values()].filter((o) => getCatalogItem(o.catalogId)?.furnishing);
    expect(beats).toBeGreaterThanOrEqual(8);
    const north = pieces.filter((o) => o.position.y < 14), south = pieces.filter((o) => o.position.y >= 16);
    expect(north.length).toBeGreaterThan(10);
    const benches = pieces.filter((o) => getCatalogItem(o.catalogId)!.furnishing!.part === 'bench');
    expect(benches.length).toBeGreaterThan(0);
    // A front faces +y at rotation 0: the north kerb's benches face south onto the road, the south's north.
    for (const b of benches) expect(b.rotation, `${b.catalogId}@${b.position.x},${b.position.y}`).toBe(b.position.y < 14 ? 0 : 180);
    const key = (o: { catalogId: string; position: { x: number } }): string => `${o.catalogId}@${o.position.x}`;
    expect(south.map(key).sort()).toEqual(north.map(key).sort());
  });
});
