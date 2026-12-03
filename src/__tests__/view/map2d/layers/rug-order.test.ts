// @vitest-environment jsdom
/** A rug in 2D paints over the road under it and under every other solid on it, a table and its rider
 *  included, whichever was drawn first: placed on a rug, laid under objects, or put back by an undo. */
import '../../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import { describe, expect, it } from 'vitest';
import { world, type SpecWorld } from '../../../spec/_world';
import { BONFIRE, POST, RUG, lendRugTraits } from '../../../_support/rug';
import { TABLE, VASE, lendTableTraits } from '../../../_support/table-top';
import { ObjectLayer } from '../../../../view/map2d/layers/object-layer';
import type { MacroCoord } from '../../../../core/model/types';

lendRugTraits();
lendTableTraits();

const ROAD = 'path-garden-stone';

/** The ids of the layer's drawn objects in paint order. */
function paintOrder(layer: ObjectLayer): string[] {
  const out: string[] = [];
  const walk = (node: PIXI.DisplayObject): void => {
    if (node.name?.startsWith('spec-')) { out.push(node.name); return; }
    if (!(node instanceof PIXI.Container)) return;
    if (node.sortableChildren) node.sortChildren();
    for (const child of node.children) walk(child);
  };
  walk(layer.container);
  return out;
}

/** Open ground in a fresh world, and a placement there that must land. */
function ground(): { w: SpecWorld; at: MacroCoord; lay: (item: string, dx: number, dy: number) => string } {
  const w = world();
  const g = w.openGround(10, 8);
  const at = { x: g.x + 3, y: g.y + 2 };
  const lay = (item: string, dx: number, dy: number): string => {
    const placed = w.place(item, at.x + dx, at.y + dy);
    if (!placed.ok) throw new Error(`${item} was refused: ${placed.refusedBy.join(', ')}`);
    return placed.id!;
  };
  return { w, at, lay };
}

describe('a rug in 2D', () => {
  it('paints under what stands on it, laid before or after them, and after an undo puts it back', () => {
    const { w, lay } = ground();
    const post = lay(POST, 1, 1);
    const rug = lay(RUG, 0, 0);
    const table = lay(TABLE, 0, 3);
    const vase = lay(VASE, 0, 3);
    const under = lay(RUG, 0, 3);
    const bonfire = lay(BONFIRE, 2, 1);
    const layer = new ObjectLayer({ state: () => w.state, requestRender: () => {} });
    // Drawn in the map's order, which puts the rugs after the post and the table they lie under.
    layer.addObjects([...w.state.objects.values()]);
    const order = paintOrder(layer);
    for (const r of [rug, under]) for (const o of [post, bonfire, table, vase]) expect(order.indexOf(r), `${r} under ${o}`).toBeLessThan(order.indexOf(o));
    expect(order.indexOf(table)).toBeLessThan(order.indexOf(vase));

    // An undo of the rug's removal draws it again after everything else.
    w.remove(rug);
    layer.sync(w.state.objects);
    expect(w.undo()).toBe(true);
    layer.sync(w.state.objects);
    const again = paintOrder(layer);
    for (const o of [post, bonfire]) expect(again.indexOf(rug), `${rug} under ${o}`).toBeLessThan(again.indexOf(o));
  });

  it('paints over the road it lies on', () => {
    const { w, lay } = ground();
    lay(ROAD, 1, 1);
    const rug = lay(RUG, 0, 0);
    const layer = new ObjectLayer({ state: () => w.state, requestRender: () => {} });
    layer.sync(w.state.objects);
    layer.flushRoadRegions();
    const regions = (layer as unknown as { roads: { regionGfx: Map<string, { g: PIXI.Container }> } }).roads.regionGfx;
    const surfaces = new Set([...regions.values()].map((e) => e.g as PIXI.DisplayObject));
    expect(surfaces.size).toBeGreaterThan(0);
    const order: string[] = [];
    const walk = (node: PIXI.DisplayObject): void => {
      if (surfaces.has(node)) { order.push('road'); return; }
      if (node.name === rug) { order.push('rug'); return; }
      if (!(node instanceof PIXI.Container)) return;
      if (node.sortableChildren) node.sortChildren();
      for (const child of node.children) walk(child);
    };
    walk(layer.container);
    expect(order).toEqual(['road', 'rug']);
  });
});
