/**
 * The preview card a tool shows where it acts: its translucent background over the footprint, the
 * refused state's stripes, its line and its marks.
 */
import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE, gridOffsetPx } from '../../geometry/world';
import { cellsBounds, type Rect } from '../../../../core/grid/rect';
import type { PreviewCell, PreviewIcon } from '../../../../tools/pointer/runtime';
import { boundaryEdges, groupByGrid, mergeCellSpans, type EdgeSegment } from '../../../../core/grid/cell-spans';
import { boundsOfSpans, hatchBars, isSolidRect, previewDots, previewIconRect, previewPalette, PREVIEW_CELL_ART, type PreviewPalette } from '../../../shared/overlay/preview-cell';
import { previewIconCanvas } from '../../../shared/overlay/preview-cell-raster';
import { gridSize } from '../../../../core/grid/grid-convert';
import { spanRect, type Shift } from './paint';
import { ghostEdges, ghostFootprint, paintTrimmedCell, strokeEdges, type DrawnGhost } from './ghost-paint';

/** One texture per glyph, uploaded once: the ghost repaints on every pointer move. */
const iconTextures = new Map<string, PIXI.Texture | null>();

function previewIconTexture(icon: PreviewIcon): PIXI.Texture | null {
  const hit = iconTextures.get(icon);
  if (hit !== undefined) return hit;
  const canvas = previewIconCanvas(icon);
  const tex = canvas ? PIXI.Texture.from(canvas) : null;
  iconTextures.set(icon, tex);
  return tex;
}

/** `r`, in cells of side `scale`, in map cells. */
function scaleRect(r: Rect, scale: number): Rect {
  return scale === 1 ? r : { x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale };
}

export class CardGhost {
  /** The card's centre glyph: a sprite rather than a path, so both views raster it once from the
   *  same drawing (view/shared/overlay/preview-cell-raster). It starts hidden, centred on its anchor. */
  readonly icon = new PIXI.Sprite();

  constructor() {
    this.icon.anchor.set(0.5);
    this.icon.visible = false;
  }

  /** Takes the glyph down; the card's strokes go with the Graphics they were painted into. */
  hide(): void {
    this.icon.visible = false;
  }

  /** Paints the card of ghost `p` into `g`. */
  paint(g: PIXI.Graphics, p: DrawnGhost, card: PreviewCell): void {
    const shift = gridOffsetPx(p.grid);
    // Cell-unit geometry below is scaled to map cells by the ghost grid's cell side.
    const scale = gridSize(p.grid);
    const { own, across, trim, spans } = ghostFootprint(p);
    const palette = previewPalette(card);
    // A card over an untrimmed footprint that fills its own bounds is the design's own shape: one
    // rounded rectangle, however many cells it spans. Anything else (an irregular shape, a stroke
    // whose corners auto-trim will cut) keeps the exact silhouette the click will leave, which is
    // what the ghost is for — at this radius the rounding is a pixel and a half.
    const bounds = p.kind === 'spans' ? boundsOfSpans(p.spans) : cellsBounds(own);
    const cellCount = p.kind === 'spans' ? p.spans.reduce((n, s) => n + s.w, 0) : own.length;
    const solid = trim.length === 0 && isSolidRect(cellCount, bounds) ? bounds : null;
    const cardRect = solid && scaleRect(solid, scale);
    // The translucent background, kept low so it doesn't hide the terrain underneath.
    g.beginFill(palette.bg, palette.bgAlpha);
    if (cardRect) roundedCardRect(g, cardRect, shift);
    else for (const sp of spans) spanRect(g, sp);
    g.endFill();
    for (const t of trim) paintTrimmedCell(g, t, shift, { color: palette.bg, alpha: palette.bgAlpha });

    // The refused state's stripes, over the same footprint the fill just covered.
    if (palette.hatch !== undefined) {
      const rects: Rect[] = cardRect
        ? [cardRect]
        : [...spans.map((sp) => scaleRect({ x: sp.x, y: sp.y, w: sp.w, h: 1 }, scale)),
           ...trim.map((t) => scaleRect({ x: t.x, y: t.y, w: 1, h: 1 }, scale))];
      g.beginFill(palette.hatch, palette.bgAlpha);
      for (const bar of hatchBars(rects)) {
        g.drawPolygon(bar.map((v, i) => v * TILE_SIZE + (i % 2 === 0 ? shift.x : shift.y)));
      }
      g.endFill();
    }

    // The card's line: the design's own inset line round a card rectangle, else the footprint's
    // outer boundary in the palette's colour.
    if (cardRect) {
      g.lineStyle({
        width: PREVIEW_CELL_ART.stroke * TILE_SIZE, color: palette.line, alpha: 1, alignment: 0,
      });
      roundedCardRect(g, cardRect, shift);
      g.lineStyle(0);
    } else {
      strokeCardEdges(g, ghostEdges(p, own, trim), shift, palette, scale);
    }
    for (const [grid, cells] of groupByGrid(across, p.grid)) {
      g.beginFill(palette.bg, palette.bgAlpha);
      for (const sp of mergeCellSpans(cells.map(({ x, y }) => ({ x, y, grid })))) spanRect(g, sp);
      g.endFill();
      strokeCardEdges(g, boundaryEdges(cells), gridOffsetPx(grid), palette, gridSize(grid));
    }

    if (bounds) this.paintMarks(g, card, palette, scaleRect(bounds, scale), shift);
  }

  /** The card's four corner dots and its centre glyph, the two parts that do not stretch with the
   *  footprint (see view/shared/overlay/preview-cell), around `bounds` in map cells from its grid's origin. */
  private paintMarks(g: PIXI.Graphics, card: PreviewCell, palette: PreviewPalette, bounds: Rect, shift: Shift): void {
    g.beginFill(palette.line, 1);
    for (const dot of previewDots(bounds)) {
      g.drawCircle(dot.x * TILE_SIZE + shift.x, dot.y * TILE_SIZE + shift.y, dot.r * TILE_SIZE);
    }
    g.endFill();
    if (!card.icon) return;
    const tex = previewIconTexture(card.icon);
    if (!tex) return;
    const rect = previewIconRect(bounds, card.icon);
    this.icon.texture = tex;
    this.icon.width = rect.w * TILE_SIZE;
    this.icon.height = rect.h * TILE_SIZE;
    this.icon.position.set(
      (bounds.x + bounds.w / 2) * TILE_SIZE + shift.x, (bounds.y + bounds.h / 2) * TILE_SIZE + shift.y,
    );
    this.icon.visible = true;
  }
}

/** The card's line along `edges`. `scale` is the side of the edges' grid cells in map cells. */
function strokeCardEdges(g: PIXI.Graphics, edges: readonly EdgeSegment[], shift: Shift, palette: PreviewPalette, scale: number): void {
  strokeEdges(g, edges, shift, scale, { width: PREVIEW_CELL_ART.stroke * TILE_SIZE, color: palette.line, alpha: 1 });
  g.lineStyle(0);
}

/** The card's background outline: the footprint, in map cells from its grid's origin, as one rounded rect. */
function roundedCardRect(g: PIXI.Graphics, b: Rect, shift: Shift): void {
  g.drawRoundedRect(
    b.x * TILE_SIZE + shift.x, b.y * TILE_SIZE + shift.y,
    b.w * TILE_SIZE, b.h * TILE_SIZE, PREVIEW_CELL_ART.radius * TILE_SIZE,
  );
}
