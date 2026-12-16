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
