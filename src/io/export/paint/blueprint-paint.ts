/**
 * Canvas 2D painting of a laid-out blueprint share image, through the map picture's own frame,
 * header, 3D card, code band, footer and maker's band. Rects are output pixels; sizes a painter adds
 * are in `layout/compose.ts`'s base coordinates, multiplied by the scale.
 */
import type { Rect } from '../../../core/grid/rect';
import { rgbaOf } from '../../../core/base/color';
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { EXPORT_CAPTION, EXPORT_CARD, EXPORT_MAP_PLACEHOLDER, FRAME_INK, SURFACE_SECONDARY, TEXT_SECONDARY } from '../../../assets/brand-palette';
import type { IconFrame } from '../../../assets/icon-urls';
import { rrPath } from '../../../view/shared/viewport/round-rect';
import { drawBrand } from './brand-band';
import { ellipsize } from './canvas-helpers';
import { DEFAULT_FOOTER } from '../footer-template';
import { drawLayersStackIcon } from './icons';
import { drawFooter, drawFrame, drawHeader, paintCodeBand, type CompositionAssets, type Painter } from './paint';
import type { BlueprintCardLayout, BlueprintComposition, BlueprintListLayout } from '../types';

const FRAME_HAIRLINE = rgbaOf(FRAME_INK, 0.1);

/** An item's picture as loaded: a whole image, or the part of an atlas `frame` marks. */
export interface LoadedIcon { image: CanvasImageSource & { width: number; height: number }; frame?: IconFrame }

/** One entry of a card's item list: the item's icon (or a road's swatch), its name, its count and,
 *  for an item the game's shop prices, what the entry costs there, which a list row shows. */
export interface BlueprintTile { icon: LoadedIcon | null; color?: string; name: string; count: string; cost?: string }

/** What one card shows, its words already translated. */
export interface BlueprintCardAssets {
  name: string;
  /** The author line as shown: the author, or Anonymous. */
  author: string;
  origin: string | null;
  pills: string[];
  tiles: BlueprintTile[];
  view: CanvasImageSource | null;
  lifted: CanvasImageSource | null;
  /** Each list section's head: its name and its total. */
  heads: Record<'objects' | 'roads', { title: string; total: string }>;
}

export interface BlueprintPaintAssets extends Pick<CompositionAssets, 'translate' | 'brand' | 'codeImg' | 'footerTokens'> {
  title: string;
  description: string;
  cards: BlueprintCardAssets[];
}

type BlueprintPainter = Painter<BlueprintPaintAssets>;

/** Draw a blueprint share image into ctx. Browser-only. */
export function paintBlueprintComposition(ctx: CanvasRenderingContext2D, comp: BlueprintComposition, assets: BlueprintPaintAssets): void {
  const S = comp.scale;
  const p: BlueprintPainter = { ctx, assets, S, FF: APP_FONT_FAMILY };
  drawFrame(ctx, comp.width, comp.height, S, false);
  if (comp.header) drawHeader(p, comp.header, [], assets);
  comp.cards.forEach((card, i) => { if (assets.cards[i]) drawCard(p, card, assets.cards[i]!); });
  if (comp.codeBand) paintCodeBand(ctx, comp.codeBand, assets, S);
  if (comp.footer) drawFooter({ ...p, assets: { footerTemplate: DEFAULT_FOOTER, footerTokens: assets.footerTokens } }, comp.footer, comp);
  drawBrand(p, comp.brand, false);
}

/** A picture drawn to cover `rect`, clipped to its rounded corners; the placeholder where there is none. */
function drawPicture(ctx: CanvasRenderingContext2D, image: CanvasImageSource | null, rect: Rect, radius: number): void {
  ctx.save();
  rrPath(ctx, rect, radius);
  ctx.clip();
  const im = image as (CanvasImageSource & { width: number; height: number }) | null;
  if (im && im.width > 0 && im.height > 0) {
    const sc = Math.max(rect.w / im.width, rect.h / im.height);
    const dw = im.width * sc, dh = im.height * sc;
    ctx.drawImage(im, rect.x + (rect.w - dw) / 2, rect.y + (rect.h - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = EXPORT_MAP_PLACEHOLDER;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.restore();
}

function drawPanel(ctx: CanvasRenderingContext2D, rect: Rect, radius: number, line: number): void {
  ctx.fillStyle = EXPORT_CARD;
  rrPath(ctx, rect, radius);
  ctx.fill();
  ctx.strokeStyle = FRAME_HAIRLINE;
  ctx.lineWidth = line;
  rrPath(ctx, rect, radius);
  ctx.stroke();
}

/** A line of text in `rect`, vertically centred and ellipsized to its width. */
function drawLine(p: BlueprintPainter, text: string, rect: Rect, font: string, color: string): void {
  const { ctx } = p;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(ellipsize(ctx, text, rect.w), rect.x, rect.y + rect.h / 2);
  ctx.textBaseline = 'alphabetic';
}

function drawPills(p: BlueprintPainter, texts: string[], rect: Rect, size: number): void {
  const { ctx, S, FF } = p;
  ctx.font = `800 ${size * S}px ${FF}`;
  const padX = 0.8 * size * S, gap = 6 * S;
  let x = rect.x;
  for (const text of texts) {
    const w = ctx.measureText(text).width + 2 * padX;
    if (x + w > rect.x + rect.w) break;
    ctx.fillStyle = SURFACE_SECONDARY;
    rrPath(ctx, { x, y: rect.y, w, h: rect.h }, rect.h / 2);
    ctx.fill();
    ctx.fillStyle = TEXT_SECONDARY;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX, rect.y + rect.h / 2 + 0.5 * S);
    x += w + gap;
  }
  ctx.textBaseline = 'alphabetic';
}

/** An icon fitted inside the square `side` px centred at (cx, cy), never stretched. */
function drawIcon(ctx: CanvasRenderingContext2D, icon: LoadedIcon, cx: number, cy: number, side: number): void {
  const { image, frame } = icon;
  const kx = frame ? image.width / frame.sheetW : 1, ky = frame ? image.height / frame.sheetH : 1;
  const sx = frame ? frame.x * kx : 0, sy = frame ? frame.y * ky : 0;
  const sw = frame ? frame.w * kx : image.width, sh = frame ? frame.h * ky : image.height;
  const sc = side / Math.max(sw, sh);
  ctx.drawImage(image, sx, sy, sw, sh, cx - (sw * sc) / 2, cy - (sh * sc) / 2, sw * sc, sh * sc);
}

/** One item tile: the icon over its count. */
function drawTile(p: BlueprintPainter, tile: BlueprintTile, rect: Rect): void {
  const { ctx, S, FF } = p;
  const textH = 12 * S;
  const iconSide = Math.min(rect.w - 6 * S, rect.h - textH - 3 * S);
  const cx = rect.x + rect.w / 2, cy = rect.y + iconSide / 2;
  if (tile.icon) drawIcon(ctx, tile.icon, cx, cy, iconSide);
  else if (tile.color) drawSwatch(ctx, tile.color, { cx, cy, side: iconSide }, 5 * S);
  ctx.fillStyle = EXPORT_CAPTION;
  ctx.font = `800 ${10 * S}px ${FF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ellipsize(ctx, tile.count, rect.w - 2 * S), cx, rect.y + rect.h - textH / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/** A road's swatch, filling a square `side` about (cx, cy) as a tile shows it. */
function drawSwatch(ctx: CanvasRenderingContext2D, color: string, { cx, cy, side }: { cx: number; cy: number; side: number }, radius: number): void {
  ctx.fillStyle = color;
  rrPath(ctx, { x: cx - side * 0.4, y: cy - side * 0.4, w: side * 0.8, h: side * 0.8 }, radius);
  ctx.fill();
}

/** Two words on one row, the first from the left and the second against the right, ellipsized to share it. */
function drawEnds(ctx: CanvasRenderingContext2D, rect: Rect, left: string, right: string, gap: number): void {
  ctx.textBaseline = 'middle';
  const cy = rect.y + rect.h / 2;
  const rightW = ctx.measureText(right).width;
  ctx.textAlign = 'right';
  ctx.fillText(right, rect.x + rect.w, cy);
  ctx.textAlign = 'left';
  ctx.fillText(ellipsize(ctx, left, rect.w - rightW - gap), rect.x, cy);
  ctx.textBaseline = 'alphabetic';
}

/** One blueprint's item list: its heading, then on a panel each section's head and its items by
 *  name, cost where the shop prices them and count, and the row counting the kinds left out. */
function drawList(p: BlueprintPainter, list: BlueprintListLayout, card: BlueprintCardAssets): void {
  const { ctx, S, FF, assets } = p;
  const isz = 15 * S, cy = list.label.y + list.label.h / 2;
  drawLayersStackIcon(ctx, list.label.x + isz / 2, cy, isz);
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.font = `800 ${13 * S}px ${FF}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(assets.translate('mode.object').toUpperCase(), list.label.x + isz + 8 * S, cy);
  ctx.textBaseline = 'alphabetic';
  drawPanel(ctx, list.panel, 12 * S, 1.5);
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.font = `800 ${11 * S}px ${FF}`;
  for (const { rect, section } of list.heads) drawEnds(ctx, rect, card.heads[section].title, card.heads[section].total, 8 * S);
  if (list.rule) {
    ctx.fillStyle = FRAME_HAIRLINE;
    ctx.fillRect(list.rule.x, list.rule.y + list.rule.h / 2 - S / 2, list.rule.w, S);
  }
  const iconSide = 22 * S;
  list.rows.forEach((rect, i) => {
    const tile = card.tiles[i];
    if (!tile) return;
    const cx = rect.x + iconSide / 2, mid = rect.y + rect.h / 2;
    if (tile.icon) drawIcon(ctx, tile.icon, cx, mid, iconSide);
    else if (tile.color) drawSwatch(ctx, tile.color, { cx, cy: mid, side: iconSide }, 5 * S);
    ctx.fillStyle = EXPORT_CAPTION;
    const nameX = rect.x + iconSide + 7 * S;
    ctx.font = `800 ${11.5 * S}px ${FF}`;
    const countW = ctx.measureText(tile.count).width;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(tile.count, rect.x + rect.w, mid);
    // A row's cost stands before its count, so the counts keep their one right edge.
    let taken = countW + 8 * S;
    if (tile.cost) {
      ctx.fillStyle = TEXT_SECONDARY;
      ctx.font = `700 ${10.5 * S}px ${FF}`;
      ctx.fillText(tile.cost, rect.x + rect.w - taken, mid);
      taken += ctx.measureText(tile.cost).width + 8 * S;
      ctx.fillStyle = EXPORT_CAPTION;
    }
    ctx.textAlign = 'left';
    ctx.font = `700 ${11.5 * S}px ${FF}`;
    ctx.fillText(ellipsize(ctx, tile.name, rect.x + rect.w - taken - nameX), nameX, mid);
    ctx.textBaseline = 'alphabetic';
  });
  if (list.more) {
    ctx.fillStyle = TEXT_SECONDARY;
    ctx.font = `800 ${11.5 * S}px ${FF}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(assets.translate('export.blueprint_more', { n: list.more.count }), list.more.rect.x, list.more.rect.y + list.more.rect.h / 2);
    ctx.textBaseline = 'alphabetic';
  }
}

/** The tile counting the kinds a card has no room for. */
function drawMore(p: BlueprintPainter, text: string, rect: Rect): void {
  const { ctx, S, FF } = p;
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.font = `800 ${12 * S}px ${FF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rect.x + rect.w / 2, rect.y + rect.h / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/** A card of a set, on its panel, or one blueprint shared alone, its name heading the image. */
function drawCard(p: BlueprintPainter, layout: BlueprintCardLayout, card: BlueprintCardAssets): void {
  const { ctx, S, FF, assets } = p;
  const alone = !layout.panel;
  if (layout.panel) drawPanel(ctx, layout.panel, 12 * S, 1.5);
  const radius = (alone ? 12 : 7) * S;
  if (layout.view) drawPicture(ctx, card.view, layout.view, radius);
  if (layout.lifted) drawPicture(ctx, card.lifted, layout.lifted, radius);
  drawLine(p, card.name, layout.name, `900 ${(alone ? 25 : 15) * S}px ${FF}`, FRAME_INK);
  const lineFont = `700 ${(alone ? 15 : 11) * S}px ${FF}`;
  drawLine(p, card.author, layout.author, lineFont, TEXT_SECONDARY);
  if (layout.origin && card.origin) drawLine(p, card.origin, layout.origin, lineFont, TEXT_SECONDARY);
  drawPills(p, card.pills, layout.pills, alone ? 12.5 : 10);
  if (layout.list) drawList(p, layout.list, card);
  if (layout.items) {
    layout.items.tiles.forEach((rect, i) => { if (card.tiles[i]) drawTile(p, card.tiles[i]!, rect); });
    const more = layout.items.more;
    if (more) drawMore(p, assets.translate('export.blueprint_more', { n: more.count }), more.rect);
  }
}
