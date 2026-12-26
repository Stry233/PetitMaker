// @vitest-environment jsdom
/** The 2D terrain layer, following edits cell by cell, draws what a full draw of the same map draws:
 *  a cut corner shows the lower step behind it, so an edit beside a cut cell changes that cell too. */
import '../../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import { describe, expect, it } from 'vitest';
import { TerrainType, world, type SpecWorld } from '../../../spec/_world';
import { TerrainLayer } from '../../../../view/map2d/layers/terrain-layer';
import { BUCKET_SIZE } from '../../../../core/grid/buckets';
import { cellsOn } from '../../../../core/grid/grid-convert';
import { TERRAIN_GRID } from '../../../../core/game/profile';
import { isBuildableZone } from '../../../../core/game/zones';
import { trimTerrainCommand } from '../../../../core/model/command-build';
import type { MacroCoord } from '../../../../core/model/types';
import { isSquareCorners } from '../../../../core/model/corners';
import { getTerrainColor } from '../../../../view/map2d/draw/terrain-color';
import { QUADRANT_OFFSETS } from '../../../../view/map2d/draw/trim-shapes';
import { QUADRANT_PX, TERRAIN_GRID_OFFSET_PX, TILE_SIZE } from '../../../../view/map2d/geometry/world';

/** Every fill the layer holds, as shape and colour, in an order that does not depend on paint order. */
function drawn(layer: TerrainLayer): string[] {
  const out: string[] = [];
  const walk = (node: PIXI.DisplayObject): void => {
    if (node instanceof PIXI.Graphics) {
      for (const data of node.geometry.graphicsData) out.push(`${JSON.stringify(data.shape)} ${data.fillStyle.color}`);
    }
    if (node instanceof PIXI.Container) for (const child of node.children) walk(child);
  };
  walk(layer.container);
  return out.sort();
}

/** A cell of open ground whose column is `column` within its render bucket, with open ground around it. */
function openCellAtColumn(w: SpecWorld, column: number): MacroCoord {
  const { cells } = w.state;
  const open = (x: number, y: number): boolean => {
    const cell = cells[y]?.[x];
    return !!cell && isBuildableZone(cell.zone) && !cell.terrain;
  };
  for (let y = 3; y < cells.length - 3; y++) {
    for (let x = 3; x < (cells[y]?.length ?? 0) - 3; x++) {
      if (x % BUCKET_SIZE !== column) continue;
      let clear = true;
      for (let dy = -2; dy <= 2 && clear; dy++) for (let dx = -2; dx <= 3 && clear; dx++) clear = open(x + dx, y + dy);
      if (clear) return { x, y };
    }
  }
  throw new Error(`no open ground at bucket column ${column}`);
}

describe('the 2D terrain layer after an edit beside a cut corner', () => {
  it.each([
    ['in the same render bucket', 4],
    ['in the next render bucket', BUCKET_SIZE - 1],
  ])('draws what a full draw does when the cut cell is %s', (_name, column) => {
    const w = world();
    const beside = openCellAtColumn(w, column);
    const cut = { x: beside.x + 1, y: beside.y };
    expect(w.stroke([cut], TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.stroke([cut], TerrainType.Mountain, 2).ok).toBe(true);
    expect(w.sandbox.execute(trimTerrainCommand(cut.x, cut.y, ['fan', 'square', 'square', 'square'])).success).toBe(true);

    const layer = new TerrainLayer(() => {});
    layer.drawFull(w.state);
    w.sandbox.bus.on('cells-changed', ({ cells }) => layer.redrawCells(cellsOn(cells, TERRAIN_GRID), w.state));

    // A lower step rises beside the cut corner, which now opens onto it.
    expect(w.stroke([beside], TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.state.cells[cut.y]![cut.x]!.terrain?.corners?.[0]).toBe('fan');
    layer.flushDirty(w.state);

    const full = new TerrainLayer(() => {});
    full.drawFull(w.state);
    expect(drawn(layer)).toEqual(drawn(full));
  });
});

/** Every half-cell quadrant a layer's rectangular fills cover, as `x,y colour`, each with the fill that covers it. */
function covered(layer: TerrainLayer): Map<string, PIXI.GraphicsData[]> {
  const quadrants = new Map<string, PIXI.GraphicsData[]>();
  const walk = (node: PIXI.DisplayObject): void => {
    if (node instanceof PIXI.Graphics) {
      for (const data of node.geometry.graphicsData) {
        if (data.type !== PIXI.SHAPES.RECT) continue;
        const r = data.shape as PIXI.Rectangle;
        for (let y = r.y; y < r.y + r.height; y += QUADRANT_PX) {
          for (let x = r.x; x < r.x + r.width; x += QUADRANT_PX) {
            const key = `${x},${y} ${data.fillStyle.color}`;
            quadrants.set(key, [...(quadrants.get(key) ?? []), data]);
          }
        }
      }
    }
    if (node instanceof PIXI.Container) for (const child of node.children) walk(child);
  };
  walk(layer.container);
  return quadrants;
}

describe('the 2D terrain layer on a wide stretch of one terrain', () => {
  // A large map's terrain held several hundred megabytes of fills, four to a cell, and phones ended the page.
  it('covers each quadrant once in the terrain\'s colour, with fewer fills than cells', () => {
    const w = world();
    const at = openCellAtColumn(w, 2);
    const cells: MacroCoord[] = [];
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 3; dx++) cells.push({ x: at.x + dx, y: at.y + dy });
    expect(w.stroke(cells, TerrainType.Mountain, 1).ok).toBe(true);
    const whole = cells.filter(({ x, y }) => isSquareCorners(w.state.cells[y]![x]!.terrain?.corners));
    expect(whole.length).toBeGreaterThan(2);

    const layer = new TerrainLayer(() => {});
    layer.drawFull(w.state);
    const quadrants = covered(layer);
    const colour = getTerrainColor(TerrainType.Mountain, 1);
    const fills = new Set<PIXI.GraphicsData>();
    for (const { x, y } of whole) {
      for (const [qx, qy] of QUADRANT_OFFSETS) {
        const over = quadrants.get(`${x * TILE_SIZE + TERRAIN_GRID_OFFSET_PX.x + qx},${y * TILE_SIZE + TERRAIN_GRID_OFFSET_PX.y + qy} ${colour}`);
        expect(over, `the quadrant ${qx},${qy} of ${x},${y} is covered once`).toHaveLength(1);
        fills.add(over![0]!);
      }
    }
    expect(fills.size).toBeLessThan(whole.length);
  });
});
