/** The size a dragged line, rectangle or circle reads beside the pointer, for the terrain brush, the
 *  eraser and Paint, driven through the map's own tool manager on a spec world. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { Pointer, brush, eraser } from './_editing';
import { ToolType, type BuildShape } from '../../../state/editing/vocabulary';

const ROSE = 'flower-rose';
const FENCE = 'decoration-darkwood-fence';

const painter = (w: Parameters<typeof brush>[0], item: string, shape: BuildShape) =>
  new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: item, picks: [item], objectBrush: 'paint', objectPaintShape: shape, objectPaintSpacing: 0 });

describe('a dragged figure shows its size', () => {
  spec('EDIT-100', 'the brush reads the width and height of a rectangle as it is dragged, and nothing once it is laid', () => {
    const w = world();
    const o = w.openGround(10, 8);
    const p = brush(w, { contentType: 'road', shape: 'rect' });
    p.press(o);
    expect(p.size, 'a press alone covers one cell and reads nothing').toBeNull();
    p.move({ x: o.x + 4, y: o.y + 2 });
    expect(p.size).toEqual({ w: 5, h: 3 });
    p.move({ x: o.x + 1, y: o.y + 5 });
    expect(p.size, 'the reading follows the figure').toEqual({ w: 2, h: 6 });
    p.release({ x: o.x + 1, y: o.y + 5 });
    expect(p.size).toBeNull();
  });

  spec('EDIT-100', 'a line reads its run, a wider brush its width too, and a circle the box around it', () => {
    const w = world();
    const o = w.openGround(14, 10);
    const line = brush(w, { contentType: 'road', shape: 'line' });
    line.press(o);
    line.move({ x: o.x + 6, y: o.y });
    expect(line.size).toEqual({ w: 7, h: 1 });
    line.held.constrain = true;
    line.move({ x: o.x + 6, y: o.y + 1 });
    expect(line.size, 'held straight').toEqual({ w: 7, h: 1 });
    line.cancel();
    expect(line.size, 'a cancelled press takes the reading with it').toBeNull();
    const wide = brush(w, { contentType: 'road', shape: 'line', brushSize: 3 });
    wide.press({ x: o.x, y: o.y + 4 });
    wide.move({ x: o.x + 6, y: o.y + 4 });
    expect(wide.size, 'the brush reaches a cell past each end').toEqual({ w: 9, h: 3 });
    wide.cancel();
    const circle = brush(w, { contentType: 'road', shape: 'circle' });
    circle.press({ x: o.x + 4, y: o.y + 4 });
    circle.move({ x: o.x + 6, y: o.y + 6 });
    expect(circle.size).toEqual({ w: 5, h: 5 });
    circle.cancel();
  });

  spec('EDIT-100', 'the eraser and Paint read their figures the same way', () => {
    const w = world();
    const o = w.openGround(12, 8);
    const e = eraser(w, { contentType: 'road', eraserShape: 'rect' });
    e.press(o);
    e.move({ x: o.x + 3, y: o.y + 1 });
    expect(e.size).toEqual({ w: 4, h: 2 });
    e.release({ x: o.x + 3, y: o.y + 1 });
    expect(e.size).toBeNull();
    const roses = painter(w, ROSE, 'rect');
    roses.press(o);
    roses.move({ x: o.x + 5, y: o.y + 3 });
    expect(roses.size).toEqual({ w: 6, h: 4 });
    roses.release({ x: o.x + 5, y: o.y + 3 });
    expect(roses.size).toBeNull();
    const fence = painter(w, FENCE, 'line');
    fence.press({ x: o.x, y: o.y + 6 });
    fence.move({ x: o.x + 8, y: o.y + 6 });
    expect(fence.size).toEqual({ w: 9, h: 1 });
    fence.cancel();
    expect(fence.size).toBeNull();
  });

  spec('EDIT-100', 'a freehand stroke and a curve read nothing', () => {
    const w = world();
    const o = w.openGround(10, 8);
    const free = brush(w, { contentType: 'road', shape: 'free' });
    free.press(o);
    free.move({ x: o.x + 4, y: o.y });
    expect(free.size).toBeNull();
    free.release({ x: o.x + 4, y: o.y });
    const curve = brush(w, { contentType: 'road', shape: 'curve' });
    curve.click({ x: o.x, y: o.y + 3 });
    curve.move({ x: o.x + 5, y: o.y + 5 });
    expect(curve.size).toBeNull();
    curve.escape();
  });
});
