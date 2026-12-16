/* What a map template lays on a fresh grid: its terrain plane (whole, or its base alone) and its landmarks. */
import { ELEVATION_MAX } from '../../game/profile';
import { OFF_MAP_ZONE, isBuildableZone } from '../../game/zones';
import { footprintTerrain } from '../../grid/footprint';
import { cloneTerrain, createGrid } from '../grid-model';
import { hasLandmark, isLaidLandmark, templateLandmarkObjects } from './landmarks';
import { decodePlanetTerrain, encodePlanetTerrain, NO_TERRAIN_TOKEN, terrainToken } from '../terrain-text';
import { TerrainType, type GridState, type MacroCell, type MapTemplate, type PlanetTerrain, type TerrainCell } from '../types';

/** Where a fresh map starts: the planet's whole terrain, or only its base. */
export type PlanetStart = 'original' | 'flat';

type TerrainSource = Pick<MapTemplate, 'width' | 'height' | 'zones' | 'cells'>;

const planes = new WeakMap<object, PlanetTerrain>();
const bases = new WeakMap<object, PlanetTerrain>();
const originals = new WeakMap<object, boolean>();

/** Whether cell `i` of `t` may hold `cell`: terrain stands only on buildable ground. */
const standsOn = (t: Pick<MapTemplate, 'width' | 'zones'>, i: number): boolean =>
  isBuildableZone(t.zones[Math.floor(i / t.width)]?.[i % t.width] ?? OFF_MAP_ZONE);

/** `t`'s terrain, one cell or none per cell, row-major: what a map started from the original terrain
 *  lays. A cell off buildable ground reads as none. Decoded once per template; a template whose text
 *  does not decode is refused before it is installed (`planet-validate.ts`). */
export function planetTerrain(t: TerrainSource): PlanetTerrain {
  const known = planes.get(t);
  if (known) return known;
  const n = t.width * t.height;
  const plane = t.cells
    ? decodePlanetTerrain(t.cells, n).map((cell, i) => (cell && standsOn(t, i) ? cell : null))
    : new Array<TerrainCell | null>(n).fill(null);
  planes.set(t, plane);
  return plane;
}

/** `t`'s base: its terrain on the cells each landmark rests on (`footprintTerrain`), none elsewhere.
 *  Every map lays it, and the load repair gives a cell back to it. */
export function baseTerrain(t: TerrainSource & Pick<MapTemplate, 'landmarks'>): PlanetTerrain {
  const known = bases.get(t);
  if (known) return known;
  const plane = planetTerrain(t);
  const base = new Array<TerrainCell | null>(plane.length).fill(null);
  for (const l of t.landmarks) {
    if (!hasLandmark(l)) continue;
    const under = footprintTerrain({ x: l.x, y: l.y, w: l.width, h: l.height });
    for (let y = Math.max(0, under.y); y < Math.min(t.height, under.y + under.h); y++) {
      for (let x = Math.max(0, under.x); x < Math.min(t.width, under.x + under.w); x++) base[y * t.width + x] = plane[y * t.width + x]!;
    }
  }
  bases.set(t, base);
  return base;
}

const inside = (t: Pick<MapTemplate, 'width' | 'height'>, x: number, y: number): boolean => x >= 0 && y >= 0 && x < t.width && y < t.height;

function planetTerrainAt(t: MapTemplate, x: number, y: number): TerrainCell | null {
  return inside(t, x, y) ? planetTerrain(t)[y * t.width + x]! : null;
}

/** A copy of the base `t` lays at (x, y), or null: a cell laid from it may be cut in place. */
export function baseTerrainAt(t: MapTemplate, x: number, y: number): TerrainCell | null {
  const cell = inside(t, x, y) ? baseTerrain(t)[y * t.width + x] : null;
  return cell ? cloneTerrain(cell) : null;
}

const tokenOf = (t: TerrainCell | null | undefined): string => (t ? terrainToken(t) : NO_TERRAIN_TOKEN);

/** Whether `cell`, at (x, y), holds exactly the base `t` lays there, none included. */
export function holdsBase(t: MapTemplate, x: number, y: number, cell: MacroCell): boolean {
  return tokenOf(cell.terrain) === tokenOf(baseTerrainAt(t, x, y));
}

/** Whether `cell`, at (x, y), holds exactly `t`'s own terrain there, none included. */
export function holdsPlanetTerrain(t: MapTemplate, x: number, y: number, cell: MacroCell): boolean {
  return tokenOf(cell.terrain) === tokenOf(planetTerrainAt(t, x, y));
}

/** Whether `t` has terrain beyond its base, so a map can start from it. */
export function hasOriginalTerrain(t: MapTemplate): boolean {
  let known = originals.get(t);
  if (known === undefined) {
    const plane = planetTerrain(t), base = baseTerrain(t);
    known = plane.some((cell, i) => tokenOf(cell) !== tokenOf(base[i]));
    originals.set(t, known);
  }
  return known;
}

/** Whether `state` is a fresh map of its template: every cell holds one of the two starts (all the
 *  base, or all the plane), and it holds no object but its laid landmarks and no plan note. A bare
 *  cell over the base reads as the base, since every load lays the base back (an empty startup grid is
 *  untouched). It runs in the first-launch check, where a throw would take the app down, so a missing
 *  row or a hole in a hand-built grid reads as untouched. */
export function isUntouchedMap(state: GridState): boolean {
  if (state.annotations?.items.length) return false;
  for (const o of state.objects.values()) if (!isLaidLandmark(o)) return false;
  const t = state.template;
  const base = baseTerrain(t);
  const holdsAll = (plane: PlanetTerrain) => state.cells.every((row, y) => !row || row.every((cell, x) => {
    const i = y * t.width + x;
    return tokenOf(cell?.terrain ?? base[i]) === tokenOf(plane[i]);
  }));
  return holdsAll(base) || holdsAll(planetTerrain(t));
}

/** The cells of `t`'s terrain the version-2 arrays cannot carry (cut corners and fillets, a cut on
 *  bare ground included), each as `index:token`, in cell order: what a planet's id and a share code's
 *  frame 7 add to those arrays. */
export function shapedCells(t: TerrainSource): string[] {
  return planetTerrain(t).flatMap((cell, i) => (cell && (cell.corners || cell.patchOnly || cell.patchBase !== undefined) ? [`${i}:${terrainToken(cell)}`] : []));
}

/** `t`'s terrain as the version-2 arrays: each cell's elevation (a water cell's water level) and the
 *  water flags, each absent when it holds nothing above 0. */
export function terrainArrays(t: TerrainSource): { terrain?: Uint8Array; water?: Uint8Array } {
  const plane = planetTerrain(t);
  const terrain = Uint8Array.from(plane, (cell) => cell?.elevation ?? 0);
  const water = Uint8Array.from(plane, (cell) => (cell?.type === TerrainType.Water ? 1 : 0));
  return {
    ...(terrain.some((e) => e > 0) ? { terrain } : {}),
    ...(water.some((e) => e > 0) ? { water } : {}),
  };
}

/** The version-1 and version-2 terrain arrays as cell text: a mountain where the elevation is above 0,
 *  water at its elevation where it is flagged, nothing off buildable ground or above `ELEVATION_MAX`;
 *  undefined when nothing is left. */
export function terrainFromArrays(t: Pick<MapTemplate, 'width' | 'height' | 'zones'>, terrain?: ArrayLike<number>, water?: ArrayLike<number>): string | undefined {
  const plane = Array.from({ length: t.width * t.height }, (_, i): TerrainCell | null => {
    const e = terrain?.[i] ?? 0;
    if (!standsOn(t, i) || e > ELEVATION_MAX) return null;
    if (water?.[i]) return { type: TerrainType.Water, elevation: e };
    return e > 0 ? { type: TerrainType.Mountain, elevation: e } : null;
  });
  return plane.some(Boolean) ? encodePlanetTerrain(plane) : undefined;
}

/** A fresh map of `template` as a new map opens: its zones, its base (`flat`) or its whole terrain
 *  (`original`), and its landmarks, with no edits, no locked layers and no provenance. */
export function createGridState(template: MapTemplate, start: PlanetStart = 'flat'): GridState {
  const state = bareGridState(template);
  const plane = start === 'original' ? planetTerrain(template) : baseTerrain(template);
  for (let y = 0; y < template.height; y++) for (let x = 0; x < template.width; x++) {
    const cell = state.cells[y]?.[x];
    const t = plane[y * template.width + x];
    if (cell && t) cell.terrain = cloneTerrain(t);
  }
  for (const o of templateLandmarkObjects(template)) state.objects.set(o.id, o);
  return state;
}

/** `template`'s zones alone: no terrain, no landmark and no locked layers. */
export function bareGridState(template: MapTemplate): GridState {
  return { template, cells: createGrid(template), objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
}
