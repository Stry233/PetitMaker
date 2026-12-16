/** A region rectangle asked to cover whole load regions grows outward to their edges while it is drawn. */
import { describe, expect, it } from 'vitest';
import { mapChunkAxes } from '../../../core/grid/map-chunks';
import type { MacroCoord } from '../../../core/model/types';
import { regionShapeCells } from '../../../tools/pointer/paint/region-shape';
import { createRegionBrush } from '../../../tools/pointer/region/region-brush';
import type { GridState } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import { makeState } from '../../_support/map-state';

const bounds = (cells: readonly MacroCoord[]) => ({
  x0: Math.min(...cells.map((c) => c.x)), y0: Math.min(...cells.map((c) => c.y)),
  x1: Math.max(...cells.map((c) => c.x)), y1: Math.max(...cells.map((c) => c.y)),
});
const drag = (w: number, h: number, anchor: MacroCoord, pointer: MacroCoord) => {
  const { template } = makeState(w, h);
  return bounds(regionShapeCells('rect', pointer, 1, {
    anchor, constrain: false, minSide: null, map: { w, h }, snap: mapChunkAxes(template),
  }));
};

describe('region rectangle snapped to load regions', () => {
  it('grows a dragged rectangle outward to whole load regions', () => {
    expect(drag(64, 64, { x: 20, y: 35 }, { x: 40, y: 50 })).toEqual({ x0: 16, y0: 32, x1: 47, y1: 63 });
  });
  it('grows the same way when dragged up and to the left', () => {
    expect(drag(64, 64, { x: 40, y: 50 }, { x: 20, y: 35 })).toEqual({ x0: 16, y0: 32, x1: 47, y1: 63 });
  });
  it('stops at the last, narrower region of a map whose side is no multiple of sixteen, however far it is pulled', () => {
    expect(drag(70, 40, { x: 60, y: 5 }, { x: 200, y: -30 })).toEqual({ x0: 48, y0: 0, x1: 69, y1: 15 });
  });
});

/** The share range's brush: one rectangle snapped to whole load regions, committed on release. */
function shareBrush(gs: GridState, start: readonly MacroCoord[] = []) {
  let region: MacroCoord[] = [...start];
  const brush = createRegionBrush({
    tool: () => 'rect', size: () => 1, constrain: () => false, grid: () => gs,
    request: () => ({ tools: ['rect'], single: true, minSide: null, snapToRegions: true }),
    region: () => region, commit: (cells) => { region = cells; }, show: () => {}, ghost: () => {},
  });
  const drag = (from: MacroCoord, to: MacroCoord) => { brush.paint(from); brush.paint(to); brush.done(); return bounds(region); };
  return { drag };
}
const block = (x0: number, y0: number, x1: number, y1: number) => {
  const cells: MacroCoord[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push({ x, y });
  return cells;
};

describe('share range brush', () => {
  it('a drag that starts inside a standing frame draws a new frame on whole load regions', () => {
    const gs = makeState(64, 64);
    const { drag } = shareBrush(gs, block(16, 16, 31, 31));
    expect(drag({ x: 20, y: 20 }, { x: 40, y: 22 })).toEqual({ x0: 16, y0: 16, x1: 47, y1: 31 });
  });
  it('frames load regions whose ground cannot be built on', () => {
    const gs = makeState(64, 64);
    for (const row of gs.cells) for (const cell of row) cell.zone = CellZone.Void;
    const { drag } = shareBrush(gs);
    expect(drag({ x: 2, y: 2 }, { x: 20, y: 3 })).toEqual({ x0: 0, y0: 0, x1: 31, y1: 15 });
  });
});
