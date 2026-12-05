import { describe, it, expect } from 'vitest';
import { CellZone, ZONE_ID_BITS, ZONES } from '../../../core/game/profile';
import {
  OFF_MAP_ZONE, RIM_ZONE, SAND_ZONE,
  groundZone, isBuildableZone, isCellZone, isGrassZone, isGroundZone, isLandZone, isOpenSeaZone, isRimZone, isSandZone, isSeaZone,
} from '../../../core/game/zones';

const ALL = Object.keys(ZONES).map(Number) as CellZone[];

describe('the zone table', () => {
  it('keeps every zone id within the bits the share codec packs', () => {
    expect(ALL.every((z) => Number.isInteger(z) && z >= 0 && z < 1 << ZONE_ID_BITS)).toBe(true);
  });

  it('names one off-map zone, one rim zone and one sand a rim keeps', () => {
    expect([OFF_MAP_ZONE, RIM_ZONE, SAND_ZONE]).toEqual([CellZone.Void, CellZone.Boundary, CellZone.Beach]);
    expect(ALL.filter(isSandZone)).toEqual([CellZone.Beach]);
    expect(isSandZone(undefined)).toBe(false);
  });

  it('answers each predicate from the zone traits', () => {
    const row = (z: CellZone) => [isBuildableZone(z), isLandZone(z), isGrassZone(z), isSeaZone(z), isOpenSeaZone(z), isRimZone(z), isGroundZone(z)];
    expect(row(CellZone.Void)).toEqual([false, false, false, true, true, false, true]);
    expect(row(CellZone.Beach)).toEqual([false, true, false, false, false, false, true]);
    expect(row(CellZone.Grass)).toEqual([true, true, true, false, false, false, true]);
    expect(row(CellZone.Boundary)).toEqual([false, false, false, true, false, true, false]);
  });

  it('reads a rim cell as the ground under it, and as open sea when it keeps none', () => {
    expect(groundZone({ zone: CellZone.Boundary, under: CellZone.Beach })).toBe(CellZone.Beach);
    expect(groundZone({ zone: CellZone.Boundary })).toBe(CellZone.Void);
    expect(groundZone({ zone: CellZone.Grass })).toBe(CellZone.Grass);
  });

  it('names a zone only for a listed whole id', () => {
    expect(ALL.every(isCellZone)).toBe(true);
    for (const v of [-1, 1.5, 8, Number.NaN, '2', undefined]) expect(isCellZone(v)).toBe(false);
    expect(isBuildableZone(undefined)).toBe(false);
  });
});
