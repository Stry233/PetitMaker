import * as PIXI from 'pixi.js-legacy';
import { APP_FONT_FAMILY } from '../../../../assets/fonts/family';
import { TILE_SIZE, gridOffsetPx } from '../../geometry/world';
import { hexStringToNumber } from '../../../../core/base/color';
import { animConfig, easeOutBack } from '../../../shared/motion/anim-config';
import { isMotionReduced } from '../../../../platform/channels/motion-state';
import { selectionPopAmplitude } from '../object-animations';
import type { Rect } from '../../../../core/grid/rect';
import { NO_SELECTION_MARKS, type SelectionMark, type SelectionMarks } from '../../../../state/selection/selection-marks';
import type { GridId } from '../../../../core/grid/grids';
import { PLACEMENT_GRID } from '../../../../core/game/profile';
import { HOVER_BOX, SELECTION_MARKS, bracketArm, ringRadius } from '../../../shared/overlay/selection-marks';
import { MAP_TEXT, MAP_INK, MAP_EDGE_ALPHA } from '../../../../assets/brand-palette';
import type { OverlayHost } from './host';
import type { WorldRect } from './paint';
import { timedBeat } from '../../../shared/viewport/frame-loop';
import { layerNumeral } from '../../../../i18n/terms/layer-name';
import { NUMERAL_LOOK } from '../../../shared/terrain/number-cells';

/** Selection marks wear the map-label treatment: warm off-white ink with a translucent dark edge. */
const SELECTION_CREAM = hexStringToNumber(MAP_TEXT);
const SELECTION_EDGE = hexStringToNumber(MAP_INK);
const SELECTION_EDGE_ALPHA = MAP_EDGE_ALPHA;
const { stroke: MARK_STROKE, edge: MARK_EDGE, pad: MARK_PAD, groupPad: MARK_GROUP_PAD, ringStroke: RING_STROKE, ringEdge: RING_EDGE } = SELECTION_MARKS;

/** A mark's rect in world px. */
function worldRect({ rect, ...mark }: SelectionMark): WorldRect {
  const shift = gridOffsetPx(mark.kind === 'box' ? mark.grid : PLACEMENT_GRID);
  return { x: rect.x * TILE_SIZE + shift.x, y: rect.y * TILE_SIZE + shift.y, w: rect.w * TILE_SIZE, h: rect.h * TILE_SIZE };
}

/** Selection marks and the hover box, in screen px whatever the zoom. */
export class OverlayMarks {
  constructor(private readonly host: OverlayHost) {}

  readonly hoverGraphics = new PIXI.Graphics();
  readonly selectionGraphics = new PIXI.Graphics();
  /** The brackets around a whole group, redrawn as members append. */
  readonly selectionFrame = new PIXI.Graphics();
  /** Holds the selection's elevation label. */
  readonly labelSlot = new PIXI.Container();
  /** The marks shown, and each one's rect in world px. */
  private selection: SelectionMarks = NO_SELECTION_MARKS;
  private selectionRects: WorldRect[] = [];
  private selectionLabel: PIXI.Text | null = null;

  private lastSelKey = '';
  private stopPop: (() => void) | null = null;

  /** Brief scale-pop of the selection ring when a new block is selected —
   *  scales the selectionGraphics around the ring's center. Skipped under
   *  reduced motion. */
  private popSelection(cx: number, cy: number, spanPx: number): void {
    if (this.host.disposed || isMotionReduced()) return;
    this.stopPop?.();
    this.stopPop = null;
    const g = this.selectionGraphics;
    g.pivot.set(cx, cy);
    g.position.set(cx, cy);
    const amp = selectionPopAmplitude(spanPx);
    let ended = false;
    const stop = this.host.play(timedBeat(animConfig.selectionPop.durationMs, (t) => {
      g.scale.set(1 - amp + amp * easeOutBack(t));
      if (t < 1) return;
      g.scale.set(1, 1); g.pivot.set(0, 0); g.position.set(0, 0);
      this.stopPop = null;
      ended = true;
    }));
    if (!ended) this.stopPop = stop;
  }

  private lastHoverKey = '';

  /**
   * The hover-preview box: what a click would select right now (the
   * hovered object's footprint, or a 1×1 terrain cell), on `grid`. Keyed so a stationary
   * hover — mousemove fires per pixel — doesn't rebuild or re-render.
   */
  showHover({ x, y, w, h }: Rect, grid: GridId): void {
    const key = `${x},${y},${w},${h},${grid}`;
    if (key === this.lastHoverKey) return;
    this.lastHoverKey = key;
    const shift = gridOffsetPx(grid);
    this.hoverRect = { x: x * TILE_SIZE + shift.x, y: y * TILE_SIZE + shift.y, w: w * TILE_SIZE, h: h * TILE_SIZE };
    this.drawHover();
  }

  private hoverRect: WorldRect | null = null;

  private drawHover(): void {
    this.host.requestRender();
    if (this.host.disposed) return;
    this.hoverGraphics.clear();
    const r = this.hoverRect;
    if (!r) return;
    const k = 1 / this.host.viewZoom;
    this.hoverGraphics.lineStyle(HOVER_BOX.stroke * k, SELECTION_EDGE, HOVER_BOX.edgeAlpha);
    this.hoverGraphics.beginFill(HOVER_BOX.fill, HOVER_BOX.fillAlpha);
    this.hoverGraphics.drawRoundedRect(r.x, r.y, r.w, r.h, HOVER_BOX.radius * k);
    this.hoverGraphics.endFill();
  }

  clearHover(): void {
    if (!this.lastHoverKey) return;
    this.lastHoverKey = '';
    this.hoverRect = null;
    this.host.requestRender();
    if (!this.host.disposed) this.hoverGraphics.clear();
  }

  /**
   * The selection's marks, whole: one mark alone wears corner brackets, or its exact outline where
   * it is a regular body's (a terrain cell, a lone road, a picked cell), with its layer's label at
   * the bottom-left corner; several wear a ring each inside the brackets of the whole. A lone mark
   * pops as it replaces another, or each time it is set where its marks say so.
   */
  setSelection(set: SelectionMarks): void {
    this.host.requestRender();
    this.selection = set;
    this.selectionRects = set.marks.map(worldRect);
    this.drawSelectionMarks();
    const mark = set.plural ? undefined : set.marks[0];
    const rect = mark && this.selectionRects[0];
    const key = rect ? `${rect.x},${rect.y},${rect.w},${rect.h}` : '';
    if (rect && (set.entersEachTime || key !== this.lastSelKey)) this.popSelection(rect.x + rect.w / 2, rect.y + rect.h / 2, Math.max(rect.w, rect.h));
    this.lastSelKey = key;

    if (this.selectionLabel) {
      this.selectionLabel.parent?.removeChild(this.selectionLabel);
      this.selectionLabel.destroy();
      this.selectionLabel = null;
    }
    if (rect && set.layer !== null) {
      // The numerals' look, a size up and in the selection's colours.
      const label = new PIXI.Text(layerNumeral(set.layer), {
        fontSize: 16, fontWeight: NUMERAL_LOOK.fontWeight, fontFamily: APP_FONT_FAMILY,
        fill: SELECTION_CREAM, stroke: SELECTION_EDGE, strokeThickness: NUMERAL_LOOK.strokeThickness,
      });
      label.x = rect.x + NUMERAL_LOOK.inset;
      label.y = rect.y + rect.h - NUMERAL_LOOK.inset;
      label.anchor.set(0, 1);
      this.selectionLabel = label;
      this.labelSlot.addChild(label);
    }
  }

  shownSelection(): readonly SelectionMark[] {
    return this.selection.marks;
  }

  /** Redraw what keeps its screen size after a zoom change. */
  rezoom(): void {
    if (this.selectionRects.length) { this.drawSelectionMarks(); this.host.requestRender(); }
    if (this.hoverRect) this.drawHover();
  }

  private drawSelectionMarks(): void {
    if (this.host.disposed) return;
    this.selectionGraphics.clear(); this.selectionFrame.clear();
    const rects = this.selectionRects;
    if (rects.length === 0) return;
    if (!this.selection.plural) {
      const mark = this.selection.marks[0]!;
      if (mark.kind === 'box' && mark.exact) this.drawOutline(rects[0]!);
      else this.drawBrackets(this.selectionGraphics, rects[0]!, MARK_PAD);
      return;
    }
    for (const r of rects) this.drawRing(r);
    const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
    const whole = { x: x0, y: y0, w: Math.max(...rects.map((r) => r.x + r.w)) - x0, h: Math.max(...rects.map((r) => r.y + r.h)) - y0 };
    this.drawBrackets(this.selectionFrame, whole, MARK_GROUP_PAD);
  }

  private drawBrackets(g: PIXI.Graphics, r: WorldRect, padPx: number): void {
    const k = 1 / this.host.viewZoom, pad = padPx * k;
    const x = r.x - pad, y = r.y - pad, w = r.w + 2 * pad, h = r.h + 2 * pad;
    const arm = bracketArm(w, h, k);
    const corners: [number, number, number, number][] = [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]];
    for (const [width, color, alpha] of [[MARK_EDGE * k, SELECTION_EDGE, SELECTION_EDGE_ALPHA], [MARK_STROKE * k, SELECTION_CREAM, 1]] as const) {
      g.lineStyle({ width, color, alpha, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
      for (const [cx, cy, sx, sy] of corners) {
        g.moveTo(cx, cy + sy * arm); g.lineTo(cx, cy); g.lineTo(cx + sx * arm, cy);
      }
    }
  }

  /** The exact outline of a regular cell, in the marks' treatment. */
  private drawOutline(r: WorldRect): void {
    const k = 1 / this.host.viewZoom, g = this.selectionGraphics;
    for (const [width, color, alpha] of [[MARK_EDGE * k, SELECTION_EDGE, SELECTION_EDGE_ALPHA], [MARK_STROKE * k, SELECTION_CREAM, 1]] as const) {
      g.lineStyle({ width, color, alpha, join: PIXI.LINE_JOIN.ROUND });
      g.drawRect(r.x, r.y, r.w, r.h);
    }
  }

  private drawRing(r: WorldRect): void {
    const k = 1 / this.host.viewZoom, g = this.selectionGraphics;
    const radius = ringRadius(r.w, r.h, k);
    g.lineStyle({ width: RING_EDGE * k, color: SELECTION_EDGE, alpha: SELECTION_EDGE_ALPHA });
    g.drawCircle(r.x + r.w / 2, r.y + r.h / 2, radius);
    g.lineStyle({ width: RING_STROKE * k, color: SELECTION_CREAM, alpha: 1 });
    g.drawCircle(r.x + r.w / 2, r.y + r.h / 2, radius);
  }

  dispose(): void {
    this.stopPop?.();
    this.stopPop = null;
  }
}
