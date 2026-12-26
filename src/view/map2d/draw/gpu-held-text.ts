import * as PIXI from 'pixi.js-legacy';

/**
 * A text whose raster lives on the GPU alone once it is uploaded there: the canvas it was drawn on, as
 * large as the raster, gives its pixels back, and is drawn again before any frame that finds the GPU's
 * copy gone (a restored context, a texture Pixi unloaded as idle, a second renderer). The Canvas2D
 * renderer draws from the canvas itself and never comes here, so there the canvas keeps its pixels.
 */
export class GpuHeldText extends PIXI.Text {
  /** The base texture's `dirtyId` the canvas was emptied at; every redraw moves the id on. */
  private emptiedAt = -1;

  protected override _render(renderer: PIXI.Renderer): void {
    const base = this.texture.baseTexture;
    const held = base._glTextures[renderer.CONTEXT_UID];
    const uploaded = held !== undefined && held.dirtyId === base.dirtyId;
    if (this.emptiedAt === base.dirtyId) {
      if (!uploaded) this.dirty = true;
    } else if (uploaded && !this.dirty) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.emptiedAt = base.dirtyId;
      // Pixi measures each face on one shared canvas, which stays as large as the last face measured.
      const measure = PIXI.TextMetrics._canvas;
      measure.width = 0;
      measure.height = 0;
    }
    super._render(renderer);
  }
}
