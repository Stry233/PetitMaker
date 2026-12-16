// @vitest-environment jsdom
/** A road ghost's patterns in 2D: wherever the ghost is carried, every textured fill samples its
 *  pattern as the map's origin phases it, and a drawing kept across the moves samples it exactly as
 *  one first drawn there. */
import '../../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GridState, PlacedObject } from '../../../../core/model/types';
import type { RoadLookup } from '../../../../core/domain/edge-cut/road-lookup';
import { makeState } from '../../../_support/map-state';
import { RoadSurfaces } from '../../../../view/map2d/layers/road-surfaces';
import { TILE_SIZE } from '../../../../view/map2d/geometry/world';
import { RoadGhostFrame } from '../../../../view/shared/road/region-cache';
import { roadMaterialSettled } from '../../../../view/shared/road/material';

vi.mock('../../../../view/shared/road/material-texture', () => ({
  roadMaterialTexture: () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    return canvas;
  },
}));

/** Patterns repeating every three cells: one in the fade and the body, one under an unpatterned edge. */
const COBBLE = 'path-cobblestone';
const BRICK = 'path-simple-brick';

/** A cobble yard beside a brick walk, standing at `at`, under the ids a ghost gives its tiles. */
function ghostTiles(at: { x: number; y: number }): PlacedObject[] {
  const out: PlacedObject[] = [];
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 7; x++) {
      out.push({ id: `ghost-${out.length}`, catalogId: x < 4 ? COBBLE : BRICK, position: { x: at.x + x, y: at.y + y }, rotation: 0, elevation: 0 });
    }
  }
  return out;
}

interface Fill { u: number[]; v: number[]; x: number[]; y: number[]; perPx: number; size: number }

/** The road ghost of `walk`'s last cell after standing at each cell before it, drawn at every cell
 *  when `drawEach` and only at the last otherwise: where its frame stands, and every textured fill's
 *  vertices with the texture coordinates Pixi draws them at. */
function carried(live: GridState, walk: readonly { x: number; y: number }[], drawEach: boolean): { origin: { x: number; y: number }; fills: Fill[] } {
  const frame = new RoadGhostFrame();
  const slot = new PIXI.Container();
  let ghost: { state: GridState; roads: RoadLookup; origin: { x: number; y: number } } | null = null;
  const surfaces = new RoadSurfaces({
    container: () => slot, requestRender: () => {}, surfaceContainerFor: () => slot,
    state: () => ghost?.state ?? null, roads: () => ghost!.roads, origin: () => ghost!.origin,
  });
  const drawings = (): PIXI.Graphics[] => slot.children.flatMap((region) => (region as PIXI.Container).children as PIXI.Graphics[]);
  walk.forEach((at, step) => {
    ghost = frame.ghost(live, ghostTiles(at), -1 - step);
    if (!drawEach && step < walk.length - 1) return;
    surfaces.flush();
    for (const g of drawings()) g.geometry.updateBatches();
  });
  const fills: Fill[] = [];
  for (const g of drawings()) {
    const { batches, points, uvs } = g.geometry;
    for (const { style: { texture, matrix }, attribStart, attribSize } of batches) {
      if (!matrix) continue;
      const fill: Fill = { u: [], v: [], x: [], y: [], perPx: matrix.a, size: texture.frame.width };
      for (let i = attribStart; i < attribStart + attribSize; i++) {
        fill.x.push(points[i * 2]!); fill.y.push(points[i * 2 + 1]!);
        fill.u.push(uvs[i * 2]!); fill.v.push(uvs[i * 2 + 1]!);
      }
      fills.push(fill);
    }
  }
  return { origin: ghost!.origin, fills };
}

/** How far `value` lies from a whole number. */
const offWhole = (value: number): number => Math.abs(value - Math.round(value));

describe('a road ghost carried across the map in 2D', () => {
  beforeAll(() => roadMaterialSettled());

  const live = makeState(48, 32);
  const walk = [{ x: 5, y: 4 }, { x: 6, y: 4 }, { x: 7, y: 6 }, { x: 12, y: 9 }];

  it('samples every pattern as the map origin phases it, at every cell of the walk', () => {
    for (let last = 1; last <= walk.length; last++) {
      const { origin, fills } = carried(live, walk.slice(0, last), true);
      expect(fills.length).toBeGreaterThan(0);
      let worst = 0;
      for (const fill of fills) {
        fill.u.forEach((u, i) => {
          // A pattern wraps, so a coordinate is right when it is whole repeats from the map's own.
          worst = Math.max(worst, offWhole(u - (fill.x[i]! + origin.x * TILE_SIZE) * fill.perPx / fill.size));
          worst = Math.max(worst, offWhole(fill.v[i]! - (fill.y[i]! + origin.y * TILE_SIZE) * fill.perPx / fill.size));
        });
      }
      expect(worst, `phase after ${last - 1} moves, frame at ${origin.x},${origin.y}`).toBeLessThan(1e-9);
    }
  });

  it('samples a drawing kept across the moves exactly as one first drawn at the last cell', () => {
    const kept = carried(live, walk, true);
    const drawnOnce = carried(live, walk, false);
    expect(kept.origin).toEqual({ x: 7, y: 5 });
    expect(drawnOnce.origin).toEqual(kept.origin);
    expect(kept.fills.map((f) => f.u)).toEqual(drawnOnce.fills.map((f) => f.u));
    expect(kept.fills.map((f) => f.v)).toEqual(drawnOnce.fills.map((f) => f.v));
  });

  it('moves the phase with the ghost: a step that is no whole repeat changes what the fills sample', () => {
    const before = carried(live, walk.slice(0, 1), true);
    const after = carried(live, walk.slice(0, 2), true);
    expect(after.fills.map((f) => f.x)).toEqual(before.fills.map((f) => f.x));
    expect(after.fills.map((f) => f.u)).not.toEqual(before.fills.map((f) => f.u));
  });
});
