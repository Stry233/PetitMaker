// The stylized band swap draws the generated picture, grid, plan notes and any AI disclosure into
// one flat image, so preview and export can treat it like an ordinary captured map.
// The disclosure is embedded in the map image so optional export bands cannot remove it.
import { AI_TAG_FILL, AI_TAG_INK } from '../../../assets/brand-palette';
import { rgbaOf } from '../../../core/base/color';
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { rrPath } from '../../../view/shared/viewport/round-rect';

/** `crop` cuts the composed picture to the part shown before the disclosure is drawn, so the part keeps it. */
export function composeStylizedBaseMap(
  stylized: CanvasImageSource, ink: HTMLImageElement | null, aiTag: string, grid: HTMLImageElement | null = null,
  crop?: (whole: HTMLCanvasElement) => HTMLCanvasElement,
): HTMLCanvasElement {
  const w = (stylized as { width?: number }).width ?? 0;
  const h = (stylized as { height?: number }).height ?? 0;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(stylized, 0, 0, w, h);
  // The grid under the ink, as the editor stacks them: notes are written over the lines.
  if (grid) ctx.drawImage(grid, 0, 0, w, h);
  if (ink) ctx.drawImage(ink, 0, 0, w, h);
  const out = crop ? crop(canvas) : canvas;
  const outCtx = out.getContext('2d');
  if (outCtx) drawAiWatermark(outCtx, out.width, out.height, aiTag);
  return out;
}

/** A small translucent pill in the band's bottom-right corner, sized off the band's own width so
 *  it reads the same at any generation resolution and survives the composed export's downscale. */
function drawAiWatermark(ctx: CanvasRenderingContext2D, w: number, h: number, label: string): void {
  if (!label) return;
  const S = w / 1000;
  const fontPx = 16 * S;
  ctx.font = `700 ${fontPx}px ${APP_FONT_FAMILY}`;
  const padX = 10 * S;
  const pillH = 26 * S;
  const pillW = ctx.measureText(label).width + padX * 2;
  const margin = 14 * S;
  const x = w - margin - pillW;
  const y = h - margin - pillH;
  rrPath(ctx, { x, y, w: pillW, h: pillH }, pillH / 2);
  ctx.fillStyle = rgbaOf(AI_TAG_FILL, 0.5);
  ctx.fill();
  ctx.fillStyle = AI_TAG_INK;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + padX, y + pillH / 2);
  ctx.textBaseline = 'alphabetic';
}
