import * as PIXI from 'pixi.js-legacy';
import type { GridState, PlacedObject } from '../../../../core/model/types';
import type { GhostBlock, GhostCell, GhostPrior, GhostPaint, GhostRequest, TrimmedCell, FlipAxes } from '../../../../tools/pointer/runtime';
import { cellGrid, type CellSet, type GridId, type MixedCellSet } from '../../../../core/grid/grids';
import { GHOST_WASH_ALPHA } from '../../../shared/overlay/ghost-geometry';
import { mergeCellSpans, type RowSpan } from '../../../../core/grid/cell-spans';
import { CURVE_FOOTPRINT, isPreviewCell } from '../../../shared/overlay/preview-cell';
import type { OverlayHost } from './host';
import { cellRect, spanRect } from './paint';
import { GHOST_LOSS } from '../../../shared/viewport/view-constants';
import { CardGhost } from './card-ghost';
import { PlacementGhost } from './placement-ghost';

/** The ghosts a tool asks for: the latest request, built in the next drawn frame as a placement
 *  (`placement-ghost.ts`) or as the preview card (`card-ghost.ts`) over one shared Graphics, and the
 *  editable curve footprint. */
export class OverlayGhosts {
  private readonly card = new CardGhost();
  private readonly placement: PlacementGhost;

  /** The loss wash, a placement's refused wash and outline, and the card's strokes. */
  readonly ghostGraphics = new PIXI.Graphics();
  readonly curveGraphics = new PIXI.Graphics();
  readonly previewIcon = this.card.icon;
  readonly placementSlot: PIXI.Container;
  readonly groupSlot: PIXI.Container;
  readonly laySlot: PIXI.Container;
  readonly turnSlot: PIXI.Container;

  constructor(private readonly host: OverlayHost, mapState: () => GridState | null = () => null) {
    this.placement = new PlacementGhost(host, mapState);
    this.placementSlot = this.placement.placementSlot;
    this.groupSlot = this.placement.groupSlot;
    this.laySlot = this.placement.laySlot;
    this.turnSlot = this.placement.turnSlot;
  }

  /** The latest ghost request, built by the next frame's `flush`. */
  private pendingGhost: GhostRequest | null = null;

  /**
   * Show a placement or the preview card over `cells`.
   * Coalesced to one rebuild per frame: a drag-shape preview arrives once per
   * pointer sample (several per frame under coalesced events), and only the
   * latest matters.
   */
  showGhost({ grid, cells }: MixedCellSet, paint: GhostPaint, trim?: readonly TrimmedCell[], losses?: readonly GhostCell[]): void {
    this.pendingGhost = { kind: 'cells', cells, paint, grid, trim, losses };
    this.host.requestRender();
  }

  /**
   * Span-native ghost for analytic drag shapes (rect/circle): a map-size
   * preview arrives as ~one span per row, so nothing ever expands to the
   * shape's full cell count. Spans must be per-row merged (the shape builders
   * in core/grid/shapes guarantee it).
   */
  showGhostSpans(spans: RowSpan[], paint: GhostPaint, grid: GridId, trim?: readonly TrimmedCell[]): void {
    this.pendingGhost = { kind: 'spans', spans, paint, grid, trim };
    this.host.requestRender();
  }

  showPlacementGhost(obj: PlacedObject, valid: boolean): void {
    this.placement.showBody(obj, valid);
  }

  showGroupPlacementGhost(members: readonly PlacedObject[], valid: boolean): void {
    this.placement.showGroup(members, valid);
  }

  clearGhost(): void {
    this.placement.hideBodies();
    this.pendingGhost = { kind: 'clear' };
    this.host.requestRender();
  }

  /** Builds the latest ghost request; the renderer calls it in every frame it draws, before drawing. */
  flush(): void {
    const p = this.pendingGhost;
    this.pendingGhost = null;
    if (!p || this.host.disposed) return;
    this.ghostGraphics.clear();
    this.placement.clearLay();
    this.card.hide();
    if (p.kind === 'clear') return;
    // A gain-less ghost with something to lose still has something to draw (a run that only
    // strips a coating and lays nothing back).
    const empty = p.kind === 'cells' ? p.cells.length === 0 && !(p.losses && p.losses.length > 0) : p.spans.length === 0;
    if (empty) return;
    // 0) the loss wash, under the gain: what this shape would replace, drawn first so a cell
    //    that both loses and gains reads as a gain over a loss rather than the reverse.
    if (p.kind === 'cells' && p.losses && p.losses.length > 0) {
      const lossSpans = mergeCellSpans(p.losses.map((c) => ({ x: c.x, y: c.y, grid: cellGrid(c, p.grid) })));
      this.ghostGraphics.beginFill(GHOST_LOSS, GHOST_WASH_ALPHA.map2d);
      for (const sp of lossSpans) spanRect(this.ghostGraphics, sp);
      this.ghostGraphics.endFill();
    }
    if (isPreviewCell(p.paint)) this.card.paint(this.ghostGraphics, p, p.paint);
    else this.placement.paint(this.ghostGraphics, p, p.paint);
  }

  turnBlocks(blocks: readonly GhostBlock[], prior: readonly GhostPrior[], pivot: { x: number; y: number }, sweepDeg: number, flip?: FlipAxes): void {
    this.placement.turnBlocks(blocks, prior, pivot, sweepDeg, flip);
  }

  showCurveFootprint({ grid, cells }: CellSet): void {
    this.curveGraphics.clear();
    this.curveGraphics.beginFill(CURVE_FOOTPRINT.color, CURVE_FOOTPRINT.alpha);
    for (const { x, y } of cells) cellRect(this.curveGraphics, x, y, grid);
    this.curveGraphics.endFill();
    this.host.requestRender();
  }

  clearCurveFootprint(): void {
    this.curveGraphics.clear();
    this.host.requestRender();
  }

  dispose(): void {
    this.pendingGhost = null;
    this.placement.dispose();
  }
}
