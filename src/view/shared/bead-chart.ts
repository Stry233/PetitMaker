import type { Rect } from '../../core/grid/rect';
import type { BeadDesign, BeadSize } from '../../core/model/bead-design';

const CELL_PX = 12;
export const rgbHex = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`;

/** Each rule uses one raster pixel. Fill their union so intersections keep the same opacity. */
export function paintBeadRules(ctx: CanvasRenderingContext2D, size: BeadSize, area: Rect): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = 'rgba(48, 38, 24, 0.26)';
  ctx.beginPath();
  for (let x = 1; x < size.width; x++) ctx.rect(Math.round(area.x + x * area.w / size.width), 0, 1, height);
  for (let y = 1; y < size.height; y++) ctx.rect(0, Math.round(area.y + y * area.h / size.height), width, 1);
  ctx.fill();
}

/** Round shared edges once so scaled thumbnails never show gaps between adjacent cells. */
function paintCells(ctx: CanvasRenderingContext2D, design: BeadDesign, x: number, y: number, scale: number): void {
  design.cells.forEach((cell, i) => {
    if (!cell) return;
    ctx.fillStyle = rgbHex(cell.rgb);
    const left = x + i % design.width * scale, top = y + Math.floor(i / design.width) * scale;
    const lx = Math.round(left), ty = Math.round(top);
    ctx.fillRect(lx, ty, Math.round(left + scale) - lx, Math.round(top + scale) - ty);
  });
}

/** The chart, its moving preview and its PNG read the same raster. */
export function paintBeadChart(canvas: HTMLCanvasElement, design: BeadDesign, grid = false): boolean {
  canvas.width = design.width * CELL_PX;
  canvas.height = design.height * CELL_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  paintCells(ctx, design, 0, 0, CELL_PX);
  if (grid) paintBeadRules(ctx, design, { x: 0, y: 0, w: canvas.width, h: canvas.height });
  return true;
}

export function beadChartThumbnail(design: BeadDesign, background: string): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 120;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 200, 120);
    const scale = Math.min(180 / design.width, 100 / design.height);
    paintCells(ctx, design, (200 - design.width * scale) / 2, (120 - design.height * scale) / 2, scale);
    return canvas.toDataURL();
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
