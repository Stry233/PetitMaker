// @vitest-environment jsdom
/** The layer numbers the 2D map writes on objects follow the game's numbering, as the cells' do. */
import '../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world } from '../_world';
import { ObjectLayer } from '../../../view/map2d/layers/object-layer';
import { OBJECT_CHILD } from '../../../view/map2d/draw/object-children';
import { layerNumber } from '../../../core/game/profile';

/** The layer numbers drawn on the object `id`, as shown. */
function numbersOn(layer: ObjectLayer, id: string): string[] {
  const out: string[] = [];
  const walk = (node: PIXI.DisplayObject): void => {
    if (!(node instanceof PIXI.Container)) return;
    if (node.name === id) {
      for (const child of node.children) if (child.name === OBJECT_CHILD.elevation && child instanceof PIXI.Text) out.push(child.text);
      return;
    }
    for (const child of node.children) walk(child);
  };
  walk(layer.container);
  return out.sort();
}

describe('layer numbers on objects', () => {
  spec('EDIT-13', 'a ramp reads the layers of the cells at its two ends', () => {
    const w = world();
    const at = w.openGround(6, 9);
    expect(w.stroke(rect(at, 6, 6), TerrainType.Mountain, 1).ok).toBe(true);
    const ramp = w.place('ramp-grassy', at.x + 2, at.y + 6);
    expect(ramp.ok).toBe(true);
    const layer = new ObjectLayer({ state: () => w.state, requestRender: () => {} });
    layer.setShowNumbers(true);
    layer.addObjects([...w.state.objects.values()]);
    expect(numbersOn(layer, ramp.id!)).toEqual([String(layerNumber(0)), String(layerNumber(1))].sort());
  });
});
