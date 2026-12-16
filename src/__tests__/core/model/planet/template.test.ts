import { describe, expect, it } from 'vitest';
import { getMapTemplate } from '../../../../config/maps';
import { CellZone } from '../../../../core/game/zones';
import {
  baseTerrain, baseTerrainAt, createGridState, hasOriginalTerrain, holdsBase, holdsPlanetTerrain, isUntouchedMap, planetTerrain,
  terrainArrays, terrainFromArrays,
} from '../../../../core/model/planet/template';
import { encodePlanetTerrain } from '../../../../core/model/terrain-text';
import { TerrainType, type MapTemplate, type TerrainCell } from '../../../../core/model/types';

const hexia = getMapTemplate('hexia');
const at = (x: number, y: number) => y * hexia.width + x;
const HILL: TerrainCell = { type: TerrainType.Mountain, elevation: 2 };

/** Hexia with one more cell in its plane: a hill at (40, 40), which is grass and outside the base. */
function withHill(cell: TerrainCell = HILL): MapTemplate {
  const plane = [...baseTerrain(hexia)];
  plane[at(40, 40)] = cell;
  return { ...hexia, cells: encodePlanetTerrain(plane) };
}

describe('a planet\'s terrain and its base', () => {
  it('lays Hexia flat as before: 588 plain layer-1 cells under the Neighbor Center and nothing else', () => {
    const raised = createGridState(hexia).cells.flat().filter((c) => c.terrain);
    expect(raised).toHaveLength(588);
    expect(raised.every((c) => c.terrain!.type === TerrainType.Mountain && c.terrain!.elevation === 1 && !c.terrain!.corners)).toBe(true);
  });

  it('derives the base from the cells under the landmarks', () => {
    const t = withHill();
    expect(baseTerrain(t)[at(40, 40)]).toBeNull();
    expect(planetTerrain(t)[at(40, 40)]).toEqual(HILL);
    expect(baseTerrain(t).filter(Boolean)).toHaveLength(588);
  });

  it('lays the plane only when a map starts from the original terrain', () => {
    const t = withHill();
    expect(createGridState(t, 'original').cells[40]![40]!.terrain).toEqual(HILL);
    expect(createGridState(t).cells[40]![40]!.terrain).toBeNull();
    expect(hasOriginalTerrain(t)).toBe(true);
    expect(hasOriginalTerrain({ ...hexia, cells: encodePlanetTerrain(baseTerrain(hexia)) })).toBe(false);
  });

  it('lays copies, so an edit to a fresh map never reaches the planet', () => {
    const t = withHill();
    createGridState(t, 'original').cells[40]![40]!.terrain!.elevation = 5;
    expect(planetTerrain(t)[at(40, 40)]).toEqual(HILL);
  });

  it('hands out copies of its base, so a trim on a laid cell never reaches the planet', () => {
    const i = baseTerrain(hexia).findIndex(Boolean);
    const x = i % hexia.width, y = Math.floor(i / hexia.width);
    const laid = baseTerrainAt(hexia, x, y)!;
    laid.corners = ['fan', 'square', 'square', 'square'];
    laid.elevation = 4;
    expect(baseTerrain(hexia)[i]).toEqual({ type: TerrainType.Mountain, elevation: 1 });
  });

  it('holds a cell only when its terrain is the same to the corner', () => {
    const t = withHill();
    const cell = { zone: CellZone.Grass, terrain: { ...HILL } };
    expect(holdsPlanetTerrain(t, 40, 40, cell)).toBe(true);
    expect(holdsBase(t, 40, 40, cell)).toBe(false);
    expect(holdsPlanetTerrain(t, 40, 40, { ...cell, terrain: { ...HILL, corners: ['fan', 'square', 'square', 'square'] } })).toBe(false);
    expect(holdsBase(t, 40, 40, { zone: CellZone.Grass, terrain: null })).toBe(true);
  });
});

describe('an untouched map', () => {
  it('is one that holds either start exactly, with no object of its own and no note', () => {
    const plane = [...baseTerrain(hexia)];
    plane[at(40, 40)] = HILL;
    plane[at(44, 40)] = HILL;
    const t: MapTemplate = { ...hexia, cells: encodePlanetTerrain(plane) };
    expect(isUntouchedMap(createGridState(t))).toBe(true);
    const s = createGridState(t, 'original');
    expect(isUntouchedMap(s)).toBe(true);
    // One hill of two flattened: the map is neither start.
    s.cells[40]![40]!.terrain = null;
    expect(isUntouchedMap(s)).toBe(false);
  });

  it('is no longer untouched once anything is built or noted', () => {
    const s = createGridState(hexia);
    s.cells[30]![30]!.terrain = { type: TerrainType.Mountain, elevation: 0, corners: ['tri-NW', 'square', 'square', 'square'] };
    expect(isUntouchedMap(s)).toBe(false);
    const noted = createGridState(hexia);
    noted.annotations = { items: [{ id: 'n', kind: 'tag', at: { x: 1, y: 1 } } as never], nextId: 1 } as never;
    expect(isUntouchedMap(noted)).toBe(false);
  });
});

describe('the version-2 terrain arrays', () => {
  const t = { width: 3, height: 1, zones: [[CellZone.Grass, CellZone.Grass, CellZone.Beach]] };

  it('become cells: mountain above 0, water where flagged on grass, nothing off grass', () => {
    const cells = terrainFromArrays(t, [2, 1, 3], [0, 1, 1])!;
    const plane = planetTerrain({ ...t, cells });
    expect(plane).toEqual([HILL, { type: TerrainType.Water, elevation: 1 }, null]);
  });

  it('leave nothing for an all-zero array, and read back as the same arrays', () => {
    expect(terrainFromArrays(t, [0, 0, 0], [0, 0, 0])).toBeUndefined();
    const cells = terrainFromArrays(t, [2, 1, 0], [0, 1, 0])!;
    const arrays = terrainArrays({ ...t, cells });
    expect([...arrays.terrain!]).toEqual([2, 1, 0]);
    expect([...arrays.water!]).toEqual([0, 1, 0]);
  });
});
