/** A road ghost carried from cell to cell: the surface it shows after any walk of whole-cell moves is
 *  the surface a ghost first shown at that cell shows, also where part of it does not land. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { GridState, PlacedObject } from '../../../../core/model/types';
import { makeExecutor, makeState, placeCmd } from '../../../_support/map-state';
import { roadStateCorners } from '../../../../core/domain/edge-cut/road-cut-states';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { buildRoadRegions, type RoadRegion } from '../../../../view/shared/road/region';
import { RoadGhostFrame, RoadRegionCache, roadSurfaceTiles } from '../../../../view/shared/road/region-cache';
import { roadBandLayout, roadMaterialSettled } from '../../../../view/shared/road/material';

const BRICK = 'path-simple-brick';
const COBBLE = 'path-cobblestone';

/** The ghost's tiles in its own cells: a brick yard with a cobble patch whose corners are cut, and a
 *  cobble spur off its right side. */
function body(): { catalogId: string; x: number; y: number; corners?: PlacedObject['corners'] }[] {
  const out: { catalogId: string; x: number; y: number; corners?: PlacedObject['corners'] }[] = [];
  for (let y = 0; y < 9; y++) {
    for (let x = 0; x < 20; x++) {
      const patch = x >= 6 && x <= 8 && y >= 3 && y <= 5;
      const corner = patch && (x === 6 || x === 8) && (y === 3 || y === 5);
      out.push({ catalogId: patch ? COBBLE : BRICK, x, y, ...(corner ? { corners: roadStateCorners(1) } : null) });
    }
  }
  for (let x = 20; x < 24; x++) out.push({ catalogId: COBBLE, x, y: 4 });
  return out;
}

/** The body's tiles standing at `at`, without those `skip` names, under the ids a ghost gives them. */
function ghostTiles(at: { x: number; y: number }, skip: (i: number) => boolean = () => false): PlacedObject[] {
  return body().flatMap((t, i): PlacedObject[] => (skip(i) ? [] : [{
    id: `ghost-${i}`, catalogId: t.catalogId, position: { x: at.x + t.x, y: at.y + t.y }, rotation: 0, elevation: 0,
    ...(t.corners ? { corners: t.corners } : null),
  }]));
}

/** Each surface on the map's cells: its material and cells, and the points of its outline. */
function surfaces(regions: readonly RoadRegion[], origin: { x: number; y: number }): { name: string; outline: [number, number][] }[] {
  return regions.map((r) => ({
    name: `${r.material}@${r.elevation}: ${r.members.map((m) => `${m.position.x + origin.x},${m.position.y + origin.y}`).sort().join(' ')}`,
    outline: r.rings.flatMap((ring) => ring.points(0).map(([x, y]): [number, number] => [x + origin.x, y + origin.y])),
  })).sort((p, q) => (p.name < q.name ? -1 : 1));
}

/** The furthest any point of `a` lies from the nearest point of `b`, in cells. A corner repeats its
 *  point once per step of its fan, and how many steps a turn of exactly some eighths takes is decided
 *  by its last bit, so outlines are compared as sets of points. */
function strayed(a: readonly [number, number][], b: readonly [number, number][]): number {
  return a.reduce((most, [x, y]) => Math.max(most, b.reduce((least, [bx, by]) => Math.min(least, Math.hypot(x - bx, y - by)), Infinity)), 0);
}

/** The area each finish of each material's bands covers, in cells. */
function bandAreas(regions: readonly RoadRegion[]): Map<string, number> {
  const ring = (points: readonly (readonly [number, number])[]): number => {
    let sum = 0;
    points.forEach(([x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]!; sum += x * ny - nx * y; });
    return Math.abs(sum) / 2;
  };
  const totals = new Map<string, number>();
  for (const region of regions) {
    const spec = getCatalogItem(region.material)!.roadMaterial!;
    for (const window of roadBandLayout(region, spec).windows) {
      window.patches().forEach((patch, i) => {
        const key = `${region.material} finish ${i}`;
        const area = patch.polygons.reduce((n, [outer, ...holes]) => n + ring(outer!) - holes.reduce((h, r) => h + ring(r), 0), 0);
        totals.set(key, (totals.get(key) ?? 0) + area);
      });
    }
  }
  return new Map([...totals].sort(([p], [q]) => (p < q ? -1 : 1)));
}

describe('a road ghost carried across the map', () => {
  beforeAll(() => roadMaterialSettled());

  /** A map with a brick road and a cobble road for the ghost to join. */
  function map(): GridState {
    const state = makeState(64, 48);
    const executor = makeExecutor(state);
    const lay = (catalogId: string, x: number, y: number): void => {
      const tile: PlacedObject = { id: `${catalogId}-${x}-${y}`, catalogId, position: { x, y }, rotation: 0, elevation: 0 };
      if (!executor.execute(placeCmd(tile)).success) throw new Error(`${tile.id} refused`);
    };
    for (let x = 2; x < 60; x++) lay(BRICK, x, 20);
    for (let y = 2; y < 44; y++) if (y !== 20) lay(COBBLE, 40, y);
    return state;
  }

  it('shows at every cell the surface a ghost first shown there shows', () => {
    const live = map();
    // Whole-cell moves by one cell, diagonally and by a jump; some beside the map's roads, some with tiles left out.
    const walk: { at: { x: number; y: number }; skip?: (i: number) => boolean }[] = [
      { at: { x: 4, y: 4 } },
      { at: { x: 5, y: 4 } },
      { at: { x: 6, y: 5 }, skip: (i) => i % 20 >= 17 },
      { at: { x: 6, y: 11 }, skip: (i) => i % 20 >= 17 },
      { at: { x: 7, y: 11 } },
      { at: { x: 15, y: 12 }, skip: (i) => i < 40 },
      { at: { x: 16, y: 21 } },
      { at: { x: 17, y: 21 }, skip: (i) => i > 150 },
      { at: { x: 4, y: 4 } },
    ];
    const frame = new RoadGhostFrame();
    const cache = new RoadRegionCache();
    const origins: string[] = [];
    walk.forEach(({ at, skip }, step) => {
      const tiles = ghostTiles(at, skip);
      const carried = frame.ghost(live, tiles, -1 - step);
      const fresh = new RoadGhostFrame().ghost(live, tiles, -100 - step);
      origins.push(`${carried.origin.x},${carried.origin.y}`);
      const carriedRegions = cache.regionsFor(carried.state, roadSurfaceTiles(carried.state), carried.roads, true);
      const freshRegions = buildRoadRegions(roadSurfaceTiles(fresh.state), fresh.roads);
      const shown = surfaces(carriedRegions, carried.origin), wanted = surfaces(freshRegions, { x: 0, y: 0 });
      expect(shown.map((r) => r.name), `surfaces at step ${step}`).toEqual(wanted.map((r) => r.name));
      // Where surfaces lie over one another (a ghost tile over a road of the map) the later one shows.
      const order = (regions: readonly RoadRegion[], origin: { x: number; y: number }): string[] => regions.map((r) => surfaces([r], origin)[0]!.name);
      expect(order(carriedRegions, carried.origin), `drawing order at step ${step}`).toEqual(order(freshRegions, { x: 0, y: 0 }));
      shown.forEach((r, i) => {
        // A trimmed corner near a tangent magnifies a coordinate's last bit; a band's grid is 1/4096 of a cell.
        expect(Math.max(strayed(r.outline, wanted[i]!.outline), strayed(wanted[i]!.outline, r.outline)), `outline of ${r.name.split(':')[0]} at step ${step}`).toBeLessThan(1e-6);
      });
      const bands = bandAreas(carriedRegions), wantedBands = bandAreas(freshRegions);
      expect([...bands.keys()], `finishes at step ${step}`).toEqual([...wantedBands.keys()]);
      for (const [finish, area] of bands) expect(area, `${finish} at step ${step}`).toBeCloseTo(wantedBands.get(finish)!, 3);
      expect(carried.beside.map((o) => o.id).sort(), `joined roads at step ${step}`).toEqual(fresh.beside.map((o) => o.id).sort());
    });
    // The frame went with the ghost, so the walk did compare a carried surface with a fresh one.
    expect(origins).toEqual(['0,0', '1,0', '2,1', '2,7', '3,7', '11,8', '12,17', '13,17', '0,0']);
  });

  it('starts a new frame for a ghost whose tiles changed places among themselves', () => {
    const live = map();
    const frame = new RoadGhostFrame();
    frame.ghost(live, ghostTiles({ x: 4, y: 4 }), -1);
    expect(frame.ghost(live, ghostTiles({ x: 9, y: 6 }), -2).origin).toEqual({ x: 5, y: 2 });
    const turned = ghostTiles({ x: 9, y: 6 }).map((t, i, all) => ({ ...t, position: all[all.length - 1 - i]!.position }));
    expect(frame.ghost(live, turned, -3).origin).toEqual({ x: 0, y: 0 });
  });
});

describe('a road ghost held over the map\'s roads', () => {
  beforeAll(() => roadMaterialSettled());

  /** A brick yard of five cells by five at (4, 4), without the cells `gaps` names. */
  function yard(gaps: readonly (readonly [number, number])[] = []): GridState {
    const state = makeState(16, 16);
    const executor = makeExecutor(state);
    for (let y = 4; y < 9; y++) {
      for (let x = 4; x < 9; x++) {
        if (gaps.some(([gx, gy]) => gx === x && gy === y)) continue;
        const tile: PlacedObject = { id: `${BRICK}-${x}-${y}`, catalogId: BRICK, position: { x, y }, rotation: 0, elevation: 0 };
        if (!executor.execute(placeCmd(tile)).success) throw new Error(`${tile.id} refused`);
      }
    }
    return state;
  }

  /** The surface a one-tile ghost of `catalogId` at (6, 6) is drawn from: its cells, and how near
   *  its outline comes to the ghost's own cell, in cells. */
  function held(live: GridState, catalogId: string): { cells: number; outlineAway: number } {
    const tile: PlacedObject = { id: 'ghost-0', catalogId, position: { x: 6, y: 6 }, rotation: 0, elevation: 0 };
    const ghost = new RoadGhostFrame().ghost(live, [tile], -1);
    const own = buildRoadRegions(roadSurfaceTiles(ghost.state), ghost.roads).find((r) => r.members.some((m) => m.id === tile.id))!;
    const away = ([px, py]: readonly [number, number]): number => {
      const x = px + ghost.origin.x, y = py + ghost.origin.y;
      return Math.hypot(Math.max(6 - x, 0, x - 7), Math.max(6 - y, 0, y - 7));
    };
    return { cells: own.members.length, outlineAway: Math.min(...own.rings.flatMap((ring) => ring.points(0).map(away))) };
  }

  it('builds a tile held inside its own surface as an inner tile, with no edge of the surface in its cell', () => {
    expect(held(yard(), BRICK).outlineAway).toBeGreaterThan(0.9);
  });

  it('gives a tile held beside a gap in its surface the corner the gap leaves', () => {
    expect(held(yard([[7, 7]]), BRICK).outlineAway).toBeLessThan(1e-6);
  });

  it('builds a tile of another surface held over the yard as the lone tile a press lays', () => {
    expect(held(yard(), COBBLE).cells).toBe(1);
  });
});
