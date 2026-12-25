/*
 * The 2D drawings of plan notes, one node per note: a zone's wash, outline and caption, a tag chip,
 * a route with its arrowhead, and the ruler every length readout is (`rulerBody`), with
 * `screenRulers` for a region frame's reading outside the notes layer. Every line wears
 * `view/shared/annotation/annotation-line.ts:ANNOTATION_LINE`; a line graphic registers how it is
 * stroked again (`Restroke`) and a part drawn in css px how it is drawn again (`Rescale`), which the
 * notes layer calls as the view's cell size moves.
 */
import * as PIXI from 'pixi.js-legacy';
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { TILE_SIZE, gridCellPx } from '../geometry/world';
import { chipTextSize, routeWidth, zoneGrid, zoneHasCaption, type ChipNote, type RouteNote, type ZoneNote } from '../../../core/model/annotation/annotations';
import { INK_ZONE_DISC, isAnnotationInk } from '../../../config/annotation-palette';
import { INK_CELLS } from '../../../core/model/annotation/text-metrics';
import { routeSamples, zoneLabelAnchor } from '../../../core/model/annotation/geometry';
import { RULER, rulerBadge, rulerBeadStep, rulerPoint, type CellEdges, type RulerSpan } from '../../../core/model/annotation/dimensions';
import { hexStringToNumber } from '../../../core/base/color';
import { MAP_EDGE_ALPHA, MAP_INK, MAP_TEXT as MAP_TEXT_HEX } from '../../../assets/brand-palette';
import {
  ANNOTATION_LINE, NOTE_LABEL, annotationDashes, annotationLineCells, annotationLineColor, dashRuns, zoneBorderPaths,
} from '../../shared/annotation/annotation-line';

/** The map-label lettering ink and its outline, as numbers because a canvas takes no CSS. */
const MAP_TEXT = hexStringToNumber(MAP_TEXT_HEX);
const INK = hexStringToNumber(MAP_INK);

/** A saved note colour may carry an alpha pair (`#rrggbbaa`): the ink draws its rgb, and white for
 *  one that does not parse. */
const hex = (color: string): number => {
  const n = hexStringToNumber(color.slice(0, 7));
  return Number.isFinite(n) ? n : 0xffffff;
};

/** Takes a line graphic's new width, and strokes it again unless `draw` is false: a part that is
 *  about to be drawn for a new scale as well takes the width and waits for that draw. */
export type Restroke = (lineCells: number, draw?: boolean) => void;
/** The cell size in css px a part drawn in screen px is drawn for, and how many px of the surface
 *  one of those css px takes: 1 on screen, more or less in a picture. In a picture `lineCells` is
 *  the ruler's own line width, the one the screen gives it at that cell size, so the line keeps its
 *  weight against the badge, and `within` the picture's frame; on screen the ruler wears the
 *  layer's standing line. */
export interface RulerScale { cellPixels: number; magnify: number; lineCells?: number; within?: CellEdges | null }
/** Draws a part in screen px again at a new scale. */
export type Rescale = (scale: RulerScale) => void;

/** How a label body inks: the text scale, the line width in cells, and where its line graphics register for restroking. */
export interface LabelInk { inkScale: number; lineCells: number; restroke: Restroke[] }

/** A graphic of annotation lines, painted at `lineCells` and registered for restroking. */
function lineGraphic(paint: (g: PIXI.Graphics, w: number) => void, lineCells: number, restroke: Restroke[]): PIXI.Graphics {
  const g = new PIXI.Graphics();
  paint(g, lineCells * TILE_SIZE);
  restroke.push((next) => { g.clear(); paint(g, next * TILE_SIZE); });
  return g;
}

/** A box of world px as its edges in cells. */
export const cellBox = (b: PIXI.Rectangle): CellEdges => ({
  left: b.x / TILE_SIZE, top: b.y / TILE_SIZE, right: (b.x + b.width) / TILE_SIZE, bottom: (b.y + b.height) / TILE_SIZE,
});

/** World px of a path in cells. */
const px = (path: ReadonlyArray<readonly [number, number]>): number[] => path.flatMap(([x, y]) => [x * TILE_SIZE, y * TILE_SIZE]);

/** One run as one continuous path; a run whose ends meet is closed so its joint is a real join. */
function tracePath(g: PIXI.Graphics, pts: readonly number[]): void {
  const n = pts.length;
  if (n < 4) return;
  const closed = n > 4 && Math.hypot(pts[0]! - pts[n - 2]!, pts[1]! - pts[n - 1]!) < 1e-3;
  g.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < (closed ? n - 2 : n); i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
  if (closed) g.closePath();
}

/** The annotation line: each run over its halo, in the note's line colour, `w` world px wide. */
function strokeLine(g: PIXI.Graphics, runs: readonly (readonly number[])[], color: string, w: number): void {
  const L = ANNOTATION_LINE;
  const join = PIXI.LINE_JOIN.ROUND, cap = PIXI.LINE_CAP.ROUND;
  g.lineStyle({ width: w * L.halo.scale, color: hexStringToNumber(L.halo.color), alpha: L.halo.alpha, join, cap });
  for (const run of runs) tracePath(g, run);
  g.lineStyle({ width: w, color: hex(annotationLineColor(color)), alpha: L.alpha, join, cap });
  for (const run of runs) tracePath(g, run);
  g.lineStyle();
}

/** The dashed variant's runs of one path, in world px. */
function dashedRuns(path: ReadonlyArray<readonly [number, number]>, w: number): number[][] {
  return dashRuns(path.map(([x, y]) => [x, y] as [number, number]), annotationDashes(w / TILE_SIZE)).map(px);
}

/** A white selection line with a dark rim stays visible over every note colour. */
function selectionStroke(g: PIXI.Graphics, runs: readonly (readonly number[])[], w: number): void {
  const S = ANNOTATION_LINE.selection;
  for (const [color, scale] of [[INK, S.rim], [0xffffff, 1]] as const) {
    g.lineStyle({ width: w * S.width * scale, color, alpha: S.alpha, join: PIXI.LINE_JOIN.ROUND, cap: PIXI.LINE_CAP.ROUND });
    for (const run of runs) tracePath(g, run);
  }
  g.lineStyle();
}

export function zoneWash(zone: ZoneNote): PIXI.Graphics {
  const g = new PIXI.Graphics();
  g.beginFill(hex(zone.color), isAnnotationInk(zone.color) ? NOTE_LABEL.wash.flat.inkAlpha : NOTE_LABEL.wash.flat.alpha);
  // Zone ink lives on the road grid, or the half grid for a half-cell step: the wash covers its cells.
  const px = gridCellPx(zoneGrid(zone));
  for (const c of zone.cells) g.drawRect(c.x * px, c.y * px, px, px);
  g.endFill();
  return g;
}

/** The border: one closed annotation line per outline, and its selection stroke. */
export function zoneOutline(zone: ZoneNote, selected: boolean, lineCells: number, restroke: Restroke[]): PIXI.Graphics {
  return lineGraphic((g, w) => {
    const runs = zoneBorderPaths(zone.cells, w / TILE_SIZE, zoneGrid(zone)).map(px);
    strokeLine(g, runs, zone.color, w);
    if (selected) selectionStroke(g, runs, w);
  }, lineCells, restroke);
}

export function zoneLabel(zone: ZoneNote, label: string, inkScale: number): PIXI.Container | null {
  if (!zoneHasCaption(zone, label)) return null;
  const withNum = zone.num > 0;
  const box = new PIXI.Container();
  const fs = INK_CELLS.zoneLabel[chipTextSize(zone.size ?? 'm')] * inkScale * TILE_SIZE;
  const { x, y } = zoneLabelAnchor(zone.cells, zoneGrid(zone));
  const X = x * TILE_SIZE;
  const Y = y * TILE_SIZE;
  const text = label ? makeText(label, labelStyle(fs, MAP_TEXT)) : null;
  const { zone: Z, rim } = NOTE_LABEL;
  const numR = fs * Z.discRadius;
  const gap = label ? fs * Z.gap : 0;
  const total = (withNum ? numR * 2 + gap : 0) + (text?.width ?? 0);
  let x0 = X - total / 2;
  if (withNum) {
    const g = new PIXI.Graphics();
    g.lineStyle(Math.max(rim.flatFloorPx.disc, fs * rim.disc), 0xffffff, rim.alpha);
    g.beginFill(isAnnotationInk(zone.color) ? hexStringToNumber(INK_ZONE_DISC) : hex(zone.color), 1);
    g.drawCircle(x0 + numR, Y, numR);
    g.endFill();
    box.addChild(g);
    const num = makeText(String(zone.num), {
      fontFamily: APP_FONT_FAMILY, fontSize: fs * Z.numberSize, fontWeight: NOTE_LABEL.weight, fill: 0xffffff,
    });
    num.anchor.set(0.5, 0.5);
    num.position.set(x0 + numR, Y);
    box.addChild(num);
    x0 += numR * 2 + gap;
  }
  if (text) {
    text.anchor.set(0, 0.5);
    text.position.set(x0, Y);
    box.addChild(text);
  }
  return box;
}

/** A tag on its own plate. */
export function chipBody(note: ChipNote, label: string, selected: boolean, ink: LabelInk): PIXI.Container {
  const { inkScale, lineCells, restroke } = ink;
  const box = new PIXI.Container();
  const X = note.x * TILE_SIZE;
  const Y = note.y * TILE_SIZE;
  const fs = INK_CELLS.text[note.size] * inkScale * TILE_SIZE;
  const text = makeText(label, {
    fontFamily: APP_FONT_FAMILY, fontSize: fs, fontWeight: NOTE_LABEL.weight, fill: isAnnotationInk(note.color) ? INK : 0xffffff,
  });
  const { chip: C, rim } = NOTE_LABEL;
  const padX = fs * C.padX;
  const h = fs * C.height;
  const g = new PIXI.Graphics();
  g.lineStyle(Math.max(rim.flatFloorPx.chip, fs * rim.chip), 0xffffff, rim.alpha);
  g.beginFill(hex(note.color), 1);
  g.drawRoundedRect(X - text.width / 2 - padX, Y - h / 2, text.width + padX * 2, h, h * C.cornerOfHeight);
  g.endFill();
  box.addChild(g);
  text.anchor.set(0.5, 0.5);
  text.position.set(X, Y);
  box.addChild(text);
  if (selected) {
    const fw = text.width + padX * 2 + fs * 0.4, fh = h + fs * 0.4;
    const frame = [X - fw / 2, Y - fh / 2, X + fw / 2, Y - fh / 2, X + fw / 2, Y + fh / 2, X - fw / 2, Y + fh / 2, X - fw / 2, Y - fh / 2];
    box.addChild(lineGraphic((sg, w) => selectionStroke(sg, [frame], w), lineCells, restroke));
  }
  return box;
}

export function routeBody(route: RouteNote, selected: boolean, lineCells: number, restroke: Restroke[]): PIXI.Graphics {
  const L = ANNOTATION_LINE;
  const samples = routeSamples(route.points);
  const halo = hexStringToNumber(L.halo.color);
  const ink = hex(annotationLineColor(route.color));
  return lineGraphic((g, base) => {
    const w = base * routeWidth(route);
    if (samples.length < 2) {
      // A one-point draft: mark the anchor so the first tap visibly landed.
      const p = samples[0];
      if (!p) return;
      g.lineStyle(w * (L.halo.scale - 1) / 2, halo, L.halo.alpha);
      g.beginFill(ink, L.alpha);
      g.drawCircle(p[0] * TILE_SIZE, p[1] * TILE_SIZE, w * L.selection.dot);
      g.endFill();
      g.lineStyle();
      return;
    }
    const whole = px(samples);
    strokeLine(g, route.dashed ? dashedRuns(samples, w) : [whole], route.color, w);
    // The arrowhead from the last segment's own direction, sized in line widths.
    const n = whole.length;
    const ex = whole[n - 2]!, ey = whole[n - 1]!;
    const qx = whole[Math.max(0, n - 8)]!, qy = whole[Math.max(1, n - 7)]!;
    const ang = Math.atan2(ey - qy, ex - qx);
    const ah = w * L.arrowHead;
    g.lineStyle({ width: w * (L.halo.scale - 1), color: halo, alpha: L.halo.alpha, join: PIXI.LINE_JOIN.ROUND });
    g.beginFill(ink, 1);
    g.drawPolygon([
      ex + Math.cos(ang) * ah * L.arrowTip, ey + Math.sin(ang) * ah * L.arrowTip,
      ex + Math.cos(ang + L.arrowWing) * ah, ey + Math.sin(ang + L.arrowWing) * ah,
      ex + Math.cos(ang - L.arrowWing) * ah, ey + Math.sin(ang - L.arrowWing) * ah,
    ]);
    g.endFill();
    g.lineStyle();
    if (selected) {
      selectionStroke(g, [whole], w);
      for (const p of route.points) {
        g.lineStyle(w * (L.halo.scale - 1) / 2, INK, L.halo.alpha);
        g.beginFill(0xffffff, 1);
        g.drawCircle(p.x * TILE_SIZE, p.y * TILE_SIZE, w * L.selection.dot);
        g.endFill();
        g.lineStyle();
      }
    }
  }, lineCells, restroke);
}

function makeText(content: string, style: Partial<PIXI.ITextStyle>): PIXI.Text {
  const text = new PIXI.Text(content, { ...style, trim: true });
  text.resolution = 2;
  return text;
}

function labelStyle(px: number, fill: number): Partial<PIXI.ITextStyle> {
  return {
    fontFamily: APP_FONT_FAMILY, fontSize: px, fontWeight: NOTE_LABEL.weight, fill,
    stroke: INK, strokeThickness: px * NOTE_LABEL.outline, lineJoin: 'round',
  };
}

/** The raster px a css px of a ruler's count takes on screen, enough for a dense display. */
const COUNT_RESOLUTION = 3;

/** A length readout as a ruler on the outer edge of what it reads (`RULER`): a line with end bars, a
 *  bead at every cell from its start and a larger one every fifth, and the count on a cream badge at
 *  the line's middle or outside it (`rulerBadge`). Every part is drawn in css px and again at each change of the cell size it is
 *  drawn for, so the ruler keeps its size on screen and its beads thin to every fifth cell when
 *  cells get small. */
export function rulerBody(
  span: RulerSpan, color: string, ink: LabelInk,
  { selected, scale: startScale, rescale, avoid = null }: { selected: boolean; scale: RulerScale; rescale: Rescale[]; avoid?: CellEdges | null },
): PIXI.Container {
  const box = new PIXI.Container();
  const g = new PIXI.Graphics();
  box.addChild(g);
  const rim = hex(annotationLineColor(color));
  const text = makeText(String(span.value), { fontFamily: APP_FONT_FAMILY, fontSize: RULER.fontPx, fontWeight: NOTE_LABEL.weight, fill: INK });
  text.resolution = COUNT_RESOLUTION;
  text.anchor.set(0.5, 0.5);
  const textPx = text.width;
  box.addChild(text);
  let layerLine = ink.lineCells * TILE_SIZE;
  const draw = ({ cellPixels, magnify, lineCells, within }: RulerScale): void => {
    const k = TILE_SIZE / cellPixels;
    const w = lineCells === undefined ? layerLine : lineCells * TILE_SIZE;
    // A point `a` cells along the span and `o` css px out from the measured cells, in world px.
    const at = (a: number, o: number): [number, number] => {
      const p = rulerPoint(span, a, o, cellPixels);
      return [p.x * TILE_SIZE, p.y * TILE_SIZE];
    };
    const seg = (a0: number, o0: number, a1: number, o1: number): number[] => [...at(a0, o0), ...at(a1, o1)];
    const step = rulerBeadStep(cellPixels);
    const badge = rulerBadge(span, cellPixels, textPx, avoid, within);
    const end = RULER.line + RULER.endPast;
    g.clear();
    strokeLine(g, [seg(0, RULER.line, span.cells, RULER.line), seg(0, 0, 0, end), seg(span.cells, 0, span.cells, end)], color, w);
    for (let i = step; i < span.cells; i += step) {
      g.lineStyle({ width: RULER.beadEdge * k, color: INK, alpha: MAP_EDGE_ALPHA });
      g.beginFill(MAP_TEXT, 1);
      g.drawCircle(...at(i, RULER.line), (i % 5 === 0 ? RULER.fifthBead : RULER.bead) * k);
      g.endFill();
    }
    const bw = badge.w * TILE_SIZE, bh = badge.h * TILE_SIZE;
    g.lineStyle({ width: RULER.rim * k, color: rim, alpha: 1 });
    g.beginFill(MAP_TEXT, 1);
    g.drawRoundedRect(badge.at.x * TILE_SIZE - bw / 2, badge.at.y * TILE_SIZE - bh / 2, bw, bh, bh / 2);
    g.endFill();
    g.lineStyle();
    // A picture that enlarges the ruler needs the count's raster as fine as the picture's px.
    text.resolution = Math.max(COUNT_RESOLUTION, Math.ceil(2 * magnify));
    text.scale.set(k);
    text.position.set(badge.at.x * TILE_SIZE, badge.at.y * TILE_SIZE);
    if (selected) {
      const { left, top, right, bottom } = span.box;
      selectionStroke(g, [px([[left, top], [right, top], [right, bottom], [left, bottom], [left, top]])], layerLine);
    }
  };
  let scale = startScale;
  draw(scale);
  ink.restroke.push((next, redraw = true) => { layerLine = next * TILE_SIZE; if (redraw) draw(scale); });
  rescale.push((next) => { scale = next; draw(next); });
  return box;
}

/** Rulers drawn on screen outside the notes layer, a region frame's reading: the body to stand in
 *  the caller's slot, and `follow`, which draws them again for the view's cell size in css px. */
export function screenRulers(
  spans: readonly RulerSpan[], color: string, cellPixels: number,
): { body: PIXI.Container; follow: (cellPixels: number) => void } {
  const restroke: Restroke[] = [];
  const rescale: Rescale[] = [];
  const body = new PIXI.Container();
  const ink: LabelInk = { inkScale: 1, lineCells: annotationLineCells(cellPixels), restroke };
  for (const span of spans) body.addChild(rulerBody(span, color, ink, { selected: false, scale: { cellPixels, magnify: 1 }, rescale }));
  return {
    body,
    follow: (next) => {
      for (const stroke of restroke) stroke(annotationLineCells(next), false);
      for (const scale of rescale) scale({ cellPixels: next, magnify: 1 });
    },
  };
}
