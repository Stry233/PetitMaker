/**
 * The canvas rasters behind 3D annotation lettering: one paint on a wide canvas, then a pixel crop,
 * and the painters for zone captions, dimension numbers and tag chips. Lettering centres on its
 * visible glyph ink.
 */
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { INK_ZONE_DISC, isAnnotationInk } from '../../../config/annotation-palette';
import { MAP_INK, MAP_TEXT } from '../../../assets/brand-palette';
import { rrPath } from '../../shared/viewport/round-rect';
import { NOTE_LABEL } from '../../shared/annotation/annotation-line';

const { weight: WEIGHT, rim: RIM, billboard: BILLBOARD } = NOTE_LABEL;
const RIM_STYLE = `rgba(255,255,255,${RIM.alpha})`;

/** The canvas raster behind a billboard, px per world unit — crisp at the fly-in's framing. */
const TEX_PX_PER_UNIT = 96;

/** Paints a label into `ctx` at raster height `hPx` and returns the width it used, in px. */
export type LabelPainter = (ctx: CanvasRenderingContext2D, hPx: number) => number;

/** The cropped raster of a label `worldH` world units tall, or null without a 2D context. */
export function rasterNoteLabel(worldH: number, paint: LabelPainter): HTMLCanvasElement | null {
  // One paint, then a pixel crop: measured on one canvas and drawn on another, a font that
  // finished loading between the two paints clipped the label mid-glyph.
  // Resolution is bounded by capping the raster height, never by truncating the width: a big
  // map's ink scale is several world units of lettering, and a width cap cuts glyphs off.
  const hPx = Math.round(Math.min(worldH * TEX_PX_PER_UNIT, 360));
  const wide = document.createElement('canvas');
  wide.width = 2048;
  wide.height = hPx;
  const wctx = wide.getContext('2d');
  if (!wctx) return null;
  const wPx = Math.ceil(Math.min(2048, Math.max(8, paint(wctx, hPx))));
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(wide, 0, 0);
  return canvas;
}

/** A zone caption: its number disc when `num` is above 0, then its label. */
export function paintZoneCaption(ctx: CanvasRenderingContext2D, h: number, label: string, num: number, color: string): number {
  const withNum = num > 0;
  const fs = h * BILLBOARD.zone;
  const Z = NOTE_LABEL.zone;
  ctx.font = `${WEIGHT} ${fs}px ${APP_FONT_FAMILY}`;
  const labelW = label ? ctx.measureText(label).width : 0;
  const numR = withNum ? fs * Z.discRadius : 0;
  const gap = label ? fs * Z.gap : 0;
  const total = (withNum ? numR * 2 + gap : 0) + labelW;
  let x = 8;
  const cy = h / 2;
  if (withNum) {
    ctx.fillStyle = isAnnotationInk(color) ? INK_ZONE_DISC : color;
    ctx.strokeStyle = RIM_STYLE;
    ctx.lineWidth = Math.max(RIM.rasterFloorPx, fs * RIM.disc);
    ctx.beginPath();
    ctx.arc(x + numR, cy, numR, 0, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `${WEIGHT} ${fs * Z.numberSize}px ${APP_FONT_FAMILY}`;
    ctx.fillText(String(num), x + numR, centeredBaseline(ctx, String(num), cy));
    x += numR * 2 + gap;
  }
  if (label) {
    ctx.font = `${WEIGHT} ${fs}px ${APP_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = MAP_INK;
    ctx.lineWidth = fs * NOTE_LABEL.outline;
    ctx.strokeText(label, x, centeredBaseline(ctx, label, cy));
    ctx.fillStyle = MAP_TEXT;
    ctx.fillText(label, x, centeredBaseline(ctx, label, cy));
  }
  return total + 16;
}

/** A measurement number lying in the map plane. */
export function paintDimensionLabel(ctx: CanvasRenderingContext2D, h: number, text: string): number {
  const fs = h * BILLBOARD.dimension;
  ctx.font = `${WEIGHT} ${fs}px ${APP_FONT_FAMILY}`;
  const width = ctx.measureText(text).width;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
  ctx.strokeStyle = MAP_INK; ctx.lineWidth = fs * NOTE_LABEL.outline;
  const y = centeredBaseline(ctx, text, h / 2);
  ctx.strokeText(text, 6, y); ctx.fillStyle = MAP_TEXT; ctx.fillText(text, 6, y);
  return width + 12;
}

/** A tag chip: the label on a rounded plate in the note's colour, outlined when selected. */
export function paintChipLabel(ctx: CanvasRenderingContext2D, h: number, label: string, color: string, selected: boolean): number {
  const fs = h * BILLBOARD.chip;
  const C = NOTE_LABEL.chip;
  ctx.font = `${WEIGHT} ${fs}px ${APP_FONT_FAMILY}`;
  const w = ctx.measureText(label).width;
  const cy = h / 2;
  const padX = fs * C.padX;
  const chipH = fs * C.height;
  const rim = Math.max(RIM.rasterFloorPx, fs * RIM.chip);
  // The plate stands in from the raster's edge by half its rim, and by the selection frame's reach.
  const inset = Math.max(4, Math.ceil(rim / 2) + 1);
  ctx.fillStyle = color;
  ctx.strokeStyle = RIM_STYLE;
  ctx.lineWidth = rim;
  rrPath(ctx, { x: inset, y: cy - chipH / 2, w: w + padX * 2, h: chipH }, chipH * C.cornerOfHeight);
  ctx.fill();
  if (selected) {
    ctx.strokeStyle = MAP_INK; ctx.lineWidth = 8; ctx.stroke();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 4;
  }
  ctx.stroke();
  ctx.fillStyle = isAnnotationInk(color) ? MAP_INK : '#fff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label, inset + padX, centeredBaseline(ctx, label, cy));
  return w + padX * 2 + inset * 2;
}

/** Center visible glyph ink rather than the font's ascent/descent line box. */
function centeredBaseline(ctx: CanvasRenderingContext2D, text: string, center: number): number {
  const metrics = ctx.measureText(text);
  return center + ((metrics.actualBoundingBoxAscent ?? 0) - (metrics.actualBoundingBoxDescent ?? 0)) / 2;
}
