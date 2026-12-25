/** Road surfaces after an edit: the surfaces a view redraws near the edit and the band windows it
 *  redraws them in are the surfaces and bands a freshly opened map draws. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { GridState, MacroCoord, PlacedObject } from '../../../../core/model/types';
import { world } from '../../../spec/_world';
import { brush } from '../../../spec/editing/_editing';
import { makeExecutor, makeState, placeCmd } from '../../../_support/map-state';
import { removeObjectCommand } from '../../../../core/model/command-build';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { roadLookup } from '../../../../state/objects/object-index';
import { buildRoadRegions, type RoadRegion } from '../../../../view/shared/road/region';
import { RoadRegionCache, roadSurfaceTiles } from '../../../../view/shared/road/region-cache';
import { roadBandLayout, roadMaterialSettled, type RoadMaterialPatch } from '../../../../view/shared/road/material';
import { CANONICAL_ROAD_STATES } from '../../../../core/domain/edge-cut/road-cut-states';

const BRICK = 'path-simple-brick';
const COBBLE = 'path-cobblestone';
const ASPHALT = 'path-urban-asphalt';

/** A map holding `tiles`, each placed through the rules. */
function paved(width: number, height: number, tiles: readonly PlacedObject[]): { state: GridState; place(tile: PlacedObject): void; remove(id: string): void } {
  const state = makeState(width, height);
  const executor = makeExecutor(state);
  const place = (tile: PlacedObject): void => {
    const result = executor.execute(placeCmd(tile));
    if (!result.success) throw new Error(`${tile.id} refused: ${JSON.stringify(result.errors)}`);
  };
  const remove = (id: string): void => {
    if (!executor.execute(removeObjectCommand({ id })).success) throw new Error(`${id} was not removed`);
  };
  tiles.forEach(place);
  return { state, place, remove };
}

const tile = (catalogId: string, x: number, y: number, corners?: PlacedObject['corners']): PlacedObject => ({
  id: `${catalogId}-${x}-${y}`, catalogId, position: { x, y }, rotation: 0, elevation: 0, ...(corners ? { corners } : null),
});

/** Each surface by its material, how many pieces it draws and how many cells it draws in. */
const signatures = (regions: readonly RoadRegion[]): string[] =>
  regions.map((r) => `${r.material}: ${r.pieces.length} pieces in ${r.cells.length} cells`).sort();

describe('road surfaces after an edit', () => {
  it.each([1, 2, 3, 4])('never draws a foreign road into a cut tile, state %i', (shape) => {
    // Surround the cut tile so every side that used to feed its missing area is occupied.
    const cut = tile(COBBLE, 5, 5, CANONICAL_ROAD_STATES[shape]);
    const neighbours = [[4, 5], [6, 5], [5, 4], [5, 6]].map(([x, y]) => tile(BRICK, x!, y!));
    const { state } = paved(12, 12, [cut, ...neighbours]);
    const regions = buildRoadRegions(roadSurfaceTiles(state), roadLookup(state));
    const brick = regions.filter((r) => r.material === BRICK);
    expect(brick.length).toBeGreaterThan(0);
    expect(brick.every((r) => r.cells.every((cell) => cell.x !== 5 || cell.y !== 5))).toBe(true);
  });

  it('keeps foreign materials out of cut corners before and after an edit', () => {
    // A brick yard holding two cobble patches with bevelled corners.
    const w = world();
    const at = w.openGround(16, 8);
    const pave = (material: string, from: MacroCoord, to: MacroCoord, autoEdgeCut: 'off' | 'rect' = 'off'): void =>
      brush(w, { contentType: 'road', shape: 'rect', tileMaterial: material, autoEdgeCut }).drag(from, to);
    const shift = (dx: number, dy: number): MacroCoord => ({ x: at.x + dx, y: at.y + dy });
    pave(BRICK, at, shift(15, 7));
    pave(COBBLE, shift(2, 3), shift(3, 4), 'rect');
    pave(COBBLE, shift(11, 3), shift(12, 4), 'rect');
    const regions = (cache: RoadRegionCache): string[] =>
      signatures(cache.regionsFor(w.state, roadSurfaceTiles(w.state), roadLookup(w.state)));
    const built = (): string[] => signatures(buildRoadRegions(roadSurfaceTiles(w.state), roadLookup(w.state)));
    const fed = (): number => buildRoadRegions(roadSurfaceTiles(w.state), roadLookup(w.state))
      .filter((r) => r.material === BRICK).reduce((n, r) => n + r.cells.length - r.members.length, 0);
    expect(fed(), 'the brick never fills the cobble cut corners').toBe(0);
    const cache = new RoadRegionCache();
    expect(regions(cache)).toEqual(built());

    // One brick beside the left patch changes; the right patch is eight cells away.
    pave(ASPHALT, shift(0, 3), shift(0, 3));
    expect(regions(cache)).toEqual(built());
    expect(fed(), 'the edit does not add foreign fills').toBe(0);
  });
});

describe('road bands in windows', () => {
  beforeAll(() => roadMaterialSettled());

  /** The area each finish of `patches` covers, in cells. */
  const areas = (patches: readonly RoadMaterialPatch[][]): number[] => {
    const ring = (points: readonly (readonly [number, number])[]): number => {
      let sum = 0;
      points.forEach(([x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]!; sum += x * ny - nx * y; });
      return Math.abs(sum) / 2;
    };
    const totals: number[] = [];
    for (const window of patches) {
      window.forEach((patch, i) => {
        totals[i] = (totals[i] ?? 0) + patch.polygons.reduce((n, [outer, ...holes]) => n + ring(outer!) - holes.reduce((h, r) => h + ring(r), 0), 0);
      });
    }
    return totals.map((a) => Math.round(a * 100) / 100);
  };

  it('draws a road that closes around a block with the same bands as one drawn whole', () => {
    // A two-cell-wide ring, 40 by 24 cells, crossing several windows on every side.
    const tiles: PlacedObject[] = [];
    for (let y = 4; y < 28; y++) {
      for (let x = 4; x < 44; x++) {
        if (x < 6 || x >= 42 || y < 6 || y >= 26) tiles.push(tile(ASPHALT, x, y));
      }
    }
    // The tiles along the top of the block come first, as when that side of the road was drawn first.
    const inner = (t: PlacedObject): boolean => t.position.y === 5 && t.position.x > 5 && t.position.x < 42;
    tiles.sort((a, b) => Number(inner(b)) - Number(inner(a)));
    const { state } = paved(48, 32, tiles);
    const [region] = buildRoadRegions(roadSurfaceTiles(state), roadLookup(state));
    const spec = getCatalogItem(ASPHALT)!.roadMaterial!;
    const windowed = roadBandLayout(region!, spec).windows.map((w) => w.patches());
    const whole = roadBandLayout(region!, spec, 4096).windows.map((w) => w.patches());
    expect(areas(windowed)).toEqual(areas(whole));
  });
});
