/** A decoded image drawn into a stencil box and read back by area, in the page's own canvas. */
import type { Stencil } from '../../recipe';
import { COMPACT_IMAGE_LIMIT } from '../stencil';
import { stencilFromPixels } from './sample';
import { stencilBrowser } from '../stencil-browser';
import type { StencilBox } from '../box';

/**
 * How much bigger than the cell grid the picture is read at before it is integrated.
 *
 * The area sampling wants the source's own pixels, but a photograph can be tens of megapixels and
 * decoding it into one buffer to average thirty pixels per cell is a lot of memory for no gain. Four
 * source pixels per quadrant is already sixteen per cell, which is plenty to integrate over; the
 * browser's own reduction handles the (moderate) step down to that.
 */
const OVERSAMPLE = 4;

/**
 * An image fitted into `box`, keeping its aspect and centred (`object-fit: contain`). Read by area:
 * a browser reduction samples pixels, keeping a one-pixel highlight and losing a whole eye, so the
 * source is decoded at a bounded multiple of the cell grid and each cell integrates the rectangle
 * under it (`picture/sample.ts`). Outside the drawn rect stays transparent, which the colour mode
 * reads as not part of the picture.
 */
export function rasterizeImage(source: CanvasImageSource, sw: number, sh: number, box: StencilBox): Stencil | null {
  const { width, height } = box;
  if (width < 1 || height < 1 || sw < 1 || sh < 1) return null;
  // Premature reduction can erase fine details and misclassify flat artwork as photographic.
  const detail = Math.max(1, COMPACT_IMAGE_LIMIT / Math.min(width, height));
  const scale = Math.min(1, (width * detail * 2 * OVERSAMPLE) / sw, (height * detail * 2 * OVERSAMPLE) / sh);
  const iw = Math.max(1, Math.round(sw * scale)), ih = Math.max(1, Math.round(sh * scale));
  const ctx = stencilBrowser()?.canvas(iw, ih);
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, iw, ih);
  const { data } = ctx.getImageData(0, 0, iw, ih);
  return stencilFromPixels({ data, width: iw, height: ih }, box);
}
