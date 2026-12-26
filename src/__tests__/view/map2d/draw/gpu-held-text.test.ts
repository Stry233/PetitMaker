// @vitest-environment jsdom
/** A map label whose raster the GPU holds keeps showing: when the GPU's copy is dropped (a restored
 *  context, a texture unloaded as idle), the label is drawn again before the frame that needs it. */
import '../../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import { describe, expect, it } from 'vitest';
import { GpuHeldText } from '../../../../view/map2d/draw/gpu-held-text';

/** A WebGL renderer as a label meets it: it uploads what a frame queued once the frame ends. */
function gpu(contextUid: number) {
  const queued: PIXI.Sprite[] = [];
  const renderer = {
    CONTEXT_UID: contextUid,
    resolution: 2,
    batch: { setObjectRenderer: () => {} },
    plugins: { batch: { render: (sprite: PIXI.Sprite) => { queued.push(sprite); } } },
  };
  /** The picture sizes the frame uploads: what the GPU shows for each label until its next upload. */
  const frame = (label: PIXI.Text): number[][] => {
    label.render(renderer as unknown as PIXI.Renderer);
    return queued.splice(0).map((sprite) => {
      const base = sprite.texture.baseTexture;
      const held = base._glTextures[contextUid];
      if (held && held.dirtyId === base.dirtyId) return [];
      base._glTextures[contextUid] = { dirtyId: base.dirtyId } as PIXI.GLTexture;
      const source = (base.resource as unknown as { source: HTMLCanvasElement }).source;
      return [source.width, source.height];
    });
  };
  const drop = (label: PIXI.Text): void => { delete label.texture.baseTexture._glTextures[contextUid]; };
  return { frame, drop };
}

describe('a label the GPU holds', () => {
  it('gives its canvas back once uploaded and uploads the same raster again after the GPU drops it', () => {
    const label = new GpuHeldText('A', { fontSize: 400 });
    const card = gpu(1);
    const [first] = card.frame(label);
    expect(first![0]).toBeGreaterThan(0);
    expect(card.frame(label)).toEqual([[]]);
    expect([label.canvas.width, label.canvas.height]).toEqual([0, 0]);
    expect(card.frame(label)).toEqual([[]]);

    card.drop(label);
    expect(card.frame(label)).toEqual([first]);
    expect(card.frame(label)).toEqual([[]]);
    expect([label.canvas.width, label.canvas.height]).toEqual([0, 0]);
  });

  it('uploads its raster to a context that replaced the lost one', () => {
    const label = new GpuHeldText('7', { fontSize: 400 });
    const lost = gpu(1);
    const [first] = lost.frame(label);
    lost.frame(label);
    expect(gpu(2).frame(label)).toEqual([first]);
  });

  it('keeps its size on the map while its canvas is empty', () => {
    const label = new GpuHeldText('A', { fontSize: 400 });
    const card = gpu(1);
    card.frame(label);
    const size = [label.width, label.height];
    card.frame(label);
    expect([label.width, label.height]).toEqual(size);
  });
});
