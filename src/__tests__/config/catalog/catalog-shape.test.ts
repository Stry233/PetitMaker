/**
 * The catalog JSON is cast to `CatalogItem` where it loads, so nothing but this file checks that the
 * data has the shape the type promises: every item the editor may meet, disabled ones and landmarks
 * included, carries the required fields and no key the type does not name (a misspelled optional key
 * would otherwise read as absent), and every trait it declares is one placement validates.
 */
import { describe, it, expect } from 'vitest';
import { getKnownItems } from '../../../state/catalog/catalog';
import { CATEGORY_BY_ID } from '../../../config/catalog/categories';
import { traitPlacementRule } from '../../../rules/placement/placement';
import { placeObjectCommand } from '../../../core/model/command-build';
import { makeState } from '../../_support/map-state';
import type { PlacementTrait, StandingSurface } from '../../../core/model/types';
import { hasTrait } from '../../../core/model/catalog/traits';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';
import { SHOP_CURRENCIES } from '../../../config/catalog/shop-currencies';
import { LOCALES } from '../../../core/model/locale';

/** The fields each trait carries beside `type`, numbers unless typed `:boolean`; `?` marks an
 *  optional one. */
const TRAIT_FIELDS: Record<PlacementTrait['type'], readonly string[]> = {
  flat: [], coatingSupport: [], plantable: [], growsOnPlantable: [], terrainBase: [],
  halfStep: [], footprintTurn: [], joinsSameItem: ['sidesOnly:boolean?'],
  joinsAtEnds: ['item:string'], crop: ['lays:string'], farmland: [],
  waterSpan: ['min', 'max'],
  heightDrop: ['layers'],
  surfaceCoating: ['layer?', 'uncut:boolean?'],
  exclusionRadius: ['radius', 'from:object?'],
  groundZones: ['onGrass:boolean', 'onSand:boolean', 'acrossBoundary:boolean'],
  surfaces: ['on:object'],
  tableTop: ['height', 'over:object?'],
  rug: [],
};

/** What a rug carries and never carries: it lies flat on the ground and keeps the roads under it, as
 *  the other ground furniture does, and stands on no water, table or span. */
const RUG_TRAITS = { with: ['flat', 'coatingSupport'], without: ['surfaces', 'tableTop', 'waterSpan', 'heightDrop', 'surfaceCoating'] } as const;

/** Every surface a `surfaces` trait may name. */
const SURFACES = { ground: true, water: true, table: true } as const satisfies Record<StandingSurface, true>;

/** A `TRAIT_FIELDS` entry's key and the type its value has. */
const fieldOf = (field: string): { name: string; type: string; optional: boolean } => {
  const [key, type = 'number'] = field.replace('?', '').split(':');
  return { name: key!, type, optional: field.endsWith('?') };
};

/** Every key a catalog entry may carry. `satisfies` holds it to the type both ways: a key the type
 *  gains or loses is a compile error here, so the runtime check below cannot drift from it. */
const ENTRY_KEYS = {
  id: true, category: true, name: true, icon: true, color: true, width: true, height: true,
  loadValue: true, loadUnknown: true, maxCount: true, ruleTBD: true, disabled: true, rotatable: true,
  artInFootprint: true, placementMode: true, traits: true, strokeConnections: true, strokeCurve: true,
  plant: true, furnishing: true, iconColor: true, footprintColor: true, roadMaterial: true, surfacePrint: true, aliases: true,
  mainColors: true, gameWords: true, shopPrice: true,
} as const satisfies Record<keyof CatalogEntry, true>;

const PLANT_KEYS = { species: true, colorFamily: true, stage: true } as const satisfies Record<keyof NonNullable<CatalogEntry['plant']>, true>;
const SHOP_PRICE_KEYS = { amount: true, currency: true, set: true } as const satisfies Record<keyof NonNullable<CatalogEntry['shopPrice']>, true>;
const FURNISHING_KEYS = { part: true, series: true } as const satisfies Record<keyof NonNullable<CatalogEntry['furnishing']>, true>;

/** The keys of `value` that `allowed` does not name. */
const strayKeys = (value: object, allowed: readonly string[]): string[] =>
  Object.keys(value).filter((key) => !allowed.includes(key));

const items = getKnownItems();

describe('catalog data', () => {
  it.each(items.map((item) => [item.id, item] as const))('%s carries the required fields', (_id, item) => {
    expect(typeof item.id).toBe('string');
    expect(CATEGORY_BY_ID.has(item.category)).toBe(true);
    expect(item.name.en).toBeTruthy();
    expect(item.name.zh).toBeTruthy();
    expect(item.icon ?? item.color).toBeTruthy();
    for (const size of [item.width, item.height]) {
      expect(size).toBeGreaterThan(0);
      expect(Number.isInteger(size * 2), 'a side is a multiple of half a cell').toBe(true);
      // A half-cell side sits flush against whole-cell neighbours only from a half-cell anchor.
      if (!Number.isInteger(size)) expect(hasTrait(item, 'halfStep'), 'a half-cell side carries halfStep').toBe(true);
    }
    expect(Number.isFinite(item.loadValue)).toBe(true);
    if (item.shopPrice !== undefined) {
      expect(strayKeys(item.shopPrice, Object.keys(SHOP_PRICE_KEYS)), `${item.id} shop price keys`).toEqual([]);
      expect(Number.isInteger(item.shopPrice.amount) && item.shopPrice.amount > 0, 'a shop price is a positive whole number').toBe(true);
      expect(SHOP_CURRENCIES.map((c) => c.id), `${item.id} shop currency`).toContain(item.shopPrice.currency);
    }
    expect(typeof item.rotatable).toBe('boolean');
    expect(['point', 'brush']).toContain(item.placementMode);
    expect(Array.isArray(item.traits)).toBe(true);
    for (const trait of item.traits) {
      for (const field of TRAIT_FIELDS[trait.type] ?? []) {
        const { name, type, optional } = fieldOf(field);
        const value = (trait as unknown as Record<string, unknown>)[name];
        if (optional && value === undefined) continue;
        expect(typeof value, `${trait.type}.${name}`).toBe(type);
      }
      if (trait.type === 'tableTop' && trait.over) {
        const { x, y, w, h } = trait.over;
        expect(strayKeys(trait.over, ['x', 'y', 'w', 'h']), 'tableTop.over keys').toEqual([]);
        expect(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= item.width && y + h <= item.height, 'tableTop.over lies within the footprint').toBe(true);
      }
      if (trait.type === 'surfaces') {
        expect(trait.on.length, 'surfaces.on names a surface').toBeGreaterThan(0);
        for (const surface of trait.on) expect(Object.keys(SURFACES), 'surfaces.on').toContain(surface);
      }
    }
    if (hasTrait(item, 'rug')) {
      for (const type of RUG_TRAITS.with) expect(hasTrait(item, type), `a rug carries ${type}`).toBe(true);
      for (const type of RUG_TRAITS.without) expect(hasTrait(item, type), `a rug carries no ${type}`).toBe(false);
    }
  });

  it.each(items.map((item) => [item.id, item] as const))('%s carries only keys its type names', (_id, item) => {
    expect(strayKeys(item, Object.keys(ENTRY_KEYS))).toEqual([]);
    expect(strayKeys(item.name, LOCALES)).toEqual([]);
    if (item.plant) expect(strayKeys(item.plant, Object.keys(PLANT_KEYS))).toEqual([]);
    if (item.furnishing) expect(strayKeys(item.furnishing, Object.keys(FURNISHING_KEYS))).toEqual([]);
    for (const trait of item.traits) {
      const fields = TRAIT_FIELDS[trait.type];
      expect(fields, trait.type).toBeDefined();
      expect(strayKeys(trait, ['type', ...(fields ?? []).map((f) => fieldOf(f).name)])).toEqual([]);
    }
  });

  it.each(items.map((item) => [item.id, item] as const))('%s declares only traits placement validates', (_id, item) => {
    const state = makeState(40, 40);
    const cmd = placeObjectCommand({ id: 'probe', catalogId: item.id, position: { x: 10, y: 10 }, rotation: 0, elevation: 0 });
    expect(() => traitPlacementRule.validate(cmd, state)).not.toThrow();
  });
});

describe('shop prices', () => {
  it('prices every item of a set alike, since the set is one purchase', () => {
    const bySet = new Map<string, Set<string>>();
    for (const { shopPrice } of getKnownItems()) {
      if (shopPrice?.set === undefined) continue;
      if (!bySet.has(shopPrice.set)) bySet.set(shopPrice.set, new Set());
      bySet.get(shopPrice.set)!.add(`${shopPrice.amount} ${shopPrice.currency}`);
    }
    expect(bySet.size).toBeGreaterThan(0);
    for (const [set, prices] of bySet) expect([...prices], `set ${set}`).toHaveLength(1);
  });
});
