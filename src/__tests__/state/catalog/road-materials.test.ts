/**
 * A road material is a catalog item. Adding one is a JSON file, not a type edit, because the game
 * ships new surfaces the way it ships new houses.
 */
import { describe, it, expect } from 'vitest';
import { LOCALES } from '../../../core/model/locale';
import { getRoadMaterials, getCatalogItem } from '../../../state/catalog/catalog';
import { SHARE_CATALOG_ORDER } from '../../../io/share/codec/catalog-order';
import { RETIRED_CATALOG_IDS } from '../../../config/catalog/retired-ids';

describe('road materials', () => {

  // The append-only order itself (released prefix fixed, new ids appended not sorted in) is
  // guarded by catalog-order.test.ts; this only checks that every road material is present there.
  it('every material is registered in the share order', () => {
    for (const m of getRoadMaterials()) expect(SHARE_CATALOG_ORDER).toContain(m.id);
  });
});

describe('path tile surfaces', () => {
  it('offers only in-game paths', () => {
    const roads = getRoadMaterials();
    expect(roads.length).toBeGreaterThan(0);
    expect(roads.filter((r) => r.id.startsWith('path-'))).toHaveLength(roads.length);
  });

  it('arms the dirt path by default, which is what leading the category means', () => {
    // The tile brush and the road macros both fall back to the category's first item, so the
    // position is a decision rather than an artefact of the barrel's order.
    expect(getRoadMaterials()[0]!.id).toBe('path-overgrown-dirt');
  });

  it('holds none of the retired plain colour surfaces', () => {
    // They were not in the game, so a map paved with one could not be rebuilt there.
    for (const id of Object.keys(RETIRED_CATALOG_IDS)) expect(getCatalogItem(id), id).toBeUndefined();
  });

  it('allows planting on the supported surfaces', () => {
    const plantable = getRoadMaterials()
      .filter((r) => r.traits?.some((t) => t.type === 'plantable'))
      .map((r) => r.id);
    expect(plantable).toEqual([
      'path-overgrown-dirt',
      'path-rustic-dirt',
      'path-tilled-soil',
      'path-park-stone',
      'path-garden-stone',
      'path-simple-flowerbed',
      'path-flower-meadow',
    ]);
  });

  it('names every path in every locale', () => {
    for (const r of getRoadMaterials()) {
      for (const loc of LOCALES) {
        expect(r.name[loc], `${r.id} ${loc}`).toBeTruthy();
      }
    }
  });
});
