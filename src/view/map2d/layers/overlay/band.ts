import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE } from '../../geometry/world';
import { hexStringToNumber } from '../../../../core/base/color';
import type { MacroRect } from '../../../interaction/marquee';
import { BAND_FILL } from '../../../shared/overlay/region-edge';
import type { OverlayHost } from './host';
import { strokeRegionEdge } from './paint';

/** The selection band over a placement-grid rect. */
export class OverlayBand {
  constructor(private readonly host: OverlayHost) {}

  readonly bandGraphics = new PIXI.Graphics();
  /** The rect the band shows, kept so a zoom change redraws its edge. */
  private rect: MacroRect | null = null;

  /** The selection band: the lightened inside and a framed region's edge, its lines at their screen
   *  widths whatever the zoom, over the raw placement-grid rect, since a band only ever selects objects. */
  showBand(rect: MacroRect): void {
    this.rect = rect;
    this.host.requestRender();
    if (this.host.disposed) return;
    const g = this.bandGraphics;
    g.clear();
    const x = rect.x * TILE_SIZE, y = rect.y * TILE_SIZE, w = rect.w * TILE_SIZE, h = rect.h * TILE_SIZE;
    g.beginFill(hexStringToNumber(BAND_FILL.color), BAND_FILL.alpha);
    g.drawRect(x, y, w, h);
    g.endFill();
    strokeRegionEdge(g, 1 / this.host.viewZoom, () => g.drawRect(x, y, w, h));
  }

  clearBand(): void {
    this.rect = null;
    this.host.requestRender();
    if (!this.host.disposed) this.bandGraphics.clear();
  }

  /** Redraw the band's edge at its screen widths after a zoom change. */
  rezoom(): void {
    if (this.rect) this.showBand(this.rect);
  }
}
