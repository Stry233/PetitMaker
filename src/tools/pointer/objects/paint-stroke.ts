/*
 * The placer with Paint chosen (EDIT-65 to EDIT-67): the brush shapes' own gesture lays the armed items
 * along a path or over an area, each spot placed as one placement is and a spot the rules refuse
 * skipped, the whole stroke one undo step. A freehand drag lays as it goes; a line, rectangle or
 * circle on release; a curve once a double-click finishes it. A joining fence is laid one piece per
 * whole cell along the shape's trace, a rectangle or circle its outline alone (EDIT-69).
 */
import type { Stroke } from '../../../core/commands/command-executor';
import type { CatalogItem, MacroCoord, PlacedObject, Rotation, ValidationError } from '../../../core/model/types';
import { cellSet } from '../../../core/grid/grids';
import { getFootprint, getRotatedSize } from '../../../core/grid/footprint';
import { dragShapeCells, splineCells, type CellLink, type DragShapeKind } from '../../../core/grid/shapes';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { joinsSidesOnly } from '../../../core/model/traits';
import { getCatalogItem } from '../../../state/catalog';
import type { ToolArming } from '../../../state/editing/arming';
import type { BuildShape } from '../../../state/editing/vocabulary';
import { paintsJoined, placesOneAtATime } from '../../../state/object-geometry';
import { violationToast } from '../../../i18n/terms/rule-copy';
import { BatchSlots, type BatchLayout, type BatchSlot } from '../../objects/batch-slots';
import { candidateObject } from '../../objects/candidate';
import { landingPlan, landPlacement } from '../../placement/land';
import { ShapeGesture } from '../paint/gestures';
import type { ToolContext } from '../runtime/types';
import { ghostParts } from '../runtime/placement-ghost';

/** Whether a press under `arming` paints: Paint chosen with every armed item one that may be laid
 *  many at a time (EDIT-69). */
export function paintsUnder(arming: ToolArming): boolean {
  return arming.objectBrush === 'paint' && arming.picks.length > 0
    && arming.picks.every((id) => !placesOneAtATime(getCatalogItem(id)));
}

/** The armed items a stroke cycles through, in the order they were picked. */
function kindsOf(arming: ToolArming): CatalogItem[] {
  return arming.picks.map((id) => getCatalogItem(id)).filter((item): item is CatalogItem => !!item);
}

/** A spot's object, standing on the ground under its anchor; `id` names a preview's. */
const slotObject = (slot: BatchSlot, ctx: ToolContext, id?: string): PlacedObject =>
  candidateObject(slot.item, slot.anchor, slot.rotation, ctx.state, id ? { id } : {});

const slotCells = (slot: BatchSlot): MacroCoord[] => {
  const { w, h } = getRotatedSize(slot.item, slot.rotation);
  return getFootprint(slot.anchor.x, slot.anchor.y, w, h);
};

/** How a joining fence's pieces link (EDIT-94): along sides alone for one that joins only there,
 *  else across corners too; null when the armed items are not laid joined. */
function joinedLink(arming: ToolArming): CellLink | null {
  const first = kindsOf(arming)[0];
  if (!first || !paintsJoined(first)) return null;
  return joinsSidesOnly(first) ? 'sides' : 'corners';
}

/** How a path lays: joined along its trace for a joining fence, else spaced along it. */
const pathLayout = (link: CellLink | null): BatchLayout => (link ? { kind: 'joined', link, outline: false } : { kind: 'path' });

/** How a figure lays: a line as a path; a rectangle or circle, for a joining fence, on its outline,
 *  else over its area from a rectangle's dragged corner or a circle's top-left. */
function figureLayout(shape: DragShapeKind, origin: MacroCoord, cells: readonly MacroCoord[], link: CellLink | null): BatchLayout {
  if (shape === 'line') return pathLayout(link);
  if (link) return { kind: 'joined', link, outline: true };
  if (shape === 'rect') return { kind: 'area', from: origin };
  return { kind: 'area', from: { x: Math.min(...cells.map((c) => c.x)), y: Math.min(...cells.map((c) => c.y)) } };
}

export class ObjectPaint {
  private readonly gesture = new ShapeGesture();
  /** The figure's press, for the area's starting corner. */
  private origin: MacroCoord | null = null;
  /** The open stroke and what it has laid and skipped so far. */
  private stroke: Stroke | null = null;
  private slots: BatchSlots | null = null;
  private placed = 0;
  private refusals: ValidationError[][] = [];
  /** The last figure previewed, so a pointer resting on one cell plans it once. */
  private previewed: string | null = null;

  /** Whether a stroke is being drawn: a press down, or a curve's anchors standing. */
  drawing(ctx: ToolContext): boolean {
    return this.gesture.freehand || this.gesture.drag.active || this.pending(ctx);
  }

  /** Whether a curve's anchors stand unfinished. */
  pending(ctx: ToolContext): boolean {
    return ctx.arming.objectPaintShape === 'curve' && this.gesture.chain.length > 0;
  }

  down(coord: MacroCoord, ctx: ToolContext): void {
    const shape = ctx.arming.objectPaintShape;
    this.previewed = null;
    // A new stroke's ghost replaces the hover's, whose lone item would otherwise stand at the press
    // cell for the whole drag (EDIT-65); a pending curve already shows its own.
    if (!this.pending(ctx)) ctx.overlay.clearGhost();
    if (shape === 'free') {
      this.open(ctx, pathLayout(joinedLink(ctx.arming)));
      this.gesture.beginFree(coord);
      this.lay([coord], ctx);
      return;
    }
    if (shape === 'curve') {
      this.gesture.chain.down(coord);
      if (!this.gesture.chain.dragging) this.previewPath(splineCells([...this.gesture.chain.points, coord], 1), ctx);
      return;
    }
    this.origin = coord;
    this.gesture.drag.begin(coord);
    this.move(coord, ctx);
  }

  move(coord: MacroCoord, ctx: ToolContext): void {
    const shape = ctx.arming.objectPaintShape;
    if (shape === 'free') {
      const swept = this.gesture.sweep(coord, 1);
      if (swept) this.lay(swept, ctx);
      return;
    }
    if (shape === 'curve') {
      const chain = this.gesture.chain;
      chain.move(coord);
      if (chain.length > 0) this.previewPath(splineCells(chain.dragging ? chain.points : [...chain.points, coord], 1), ctx);
      return;
    }
    if (!this.gesture.drag.active || !this.origin) return;
    const end = this.gesture.drag.end(coord, shape, ctx.modifiers.constrain);
    // Everything the figure's spots are laid from: a turn, a spacing or a pick changed mid-drag
    // re-samples an unmoved pointer, and must draw at once.
    const { placementRotation, objectPaintSpacing, picks } = ctx.arming;
    const key = `${shape}|${end.x},${end.y}|${placementRotation}|${objectPaintSpacing}|${picks.join(',')}`;
    if (key === this.previewed) return;
    this.previewed = key;
    const link = joinedLink(ctx.arming);
    const cells = dragShapeCells(shape, this.origin, end, 1, link ?? undefined);
    this.preview(this.planned(ctx, figureLayout(shape, this.origin, cells, link), cells), ctx);
  }

  /** Ends the press; true when it closed a stroke that laid something. */
  up(coord: MacroCoord, ctx: ToolContext): boolean {
    const shape: BuildShape = ctx.arming.objectPaintShape;
    if (shape === 'free') return this.gesture.endFree() !== null && this.finish(ctx);
    if (shape === 'curve') {
      const chain = this.gesture.chain;
      if (chain.up(coord, ctx.eventTime, ctx.doubleTapMs) !== 'finish') {
        this.previewPath(splineCells([...chain.points, coord], 1), ctx);
        return false;
      }
      const cells = splineCells(chain.points, 1);
      chain.clear();
      ctx.overlay.clearGhost();
      this.open(ctx, pathLayout(joinedLink(ctx.arming)));
      this.lay(cells, ctx);
      return this.finish(ctx);
    }
    const origin = this.origin;
    const link = joinedLink(ctx.arming);
    const figure = this.gesture.releaseFigure(coord, shape, 1, ctx.modifiers.constrain, link ?? undefined);
    this.origin = null;
    this.previewed = null;
    if (!figure || !origin) return false;
    ctx.overlay.clearGhost();
    this.open(ctx, figureLayout(shape, origin, figure.cells, link));
    this.lay(figure.cells, ctx);
    return this.finish(ctx);
  }

  /** The press never happened: what it laid goes without a redo step, and a curve keeps the anchors
   *  it had before the press. */
  cancel(ctx: ToolContext): void {
    if (this.gesture.endFree()) this.stroke?.rollback();
    this.gesture.chain.cancelPress();
    this.gesture.drag.clear();
    this.origin = null;
    this.reset();
    ctx.overlay.clearGhost();
  }

  /** Escape: an unfinished curve goes, having laid nothing. */
  cancelPending(ctx: ToolContext): boolean {
    if (!this.pending(ctx)) return false;
    this.gesture.chain.clear();
    ctx.overlay.clearGhost();
    return true;
  }

  /** Delete: the curve's newest anchor goes. */
  undoPendingStep(ctx: ToolContext): boolean {
    if (ctx.arming.objectPaintShape !== 'curve' || !this.gesture.chain.undoStep()) return false;
    if (this.gesture.chain.length === 0) ctx.overlay.clearGhost();
    else this.previewPath(splineCells(this.gesture.chain.points, 1), ctx);
    return true;
  }

  clear(ctx: ToolContext): void {
    this.gesture.clear();
    this.origin = null;
    this.reset();
    ctx.overlay.clearGhost();
  }

  private open(ctx: ToolContext, layout: BatchLayout): void {
    this.stroke = ctx.beginStroke();
    this.slots = this.slotsFor(ctx, layout);
    this.placed = 0;
    this.refusals = [];
  }

  /** A fresh run of spots under the arming: its picked items, spacing and pending turn. */
  private slotsFor(ctx: ToolContext, layout: BatchLayout): BatchSlots {
    return new BatchSlots(kindsOf(ctx.arming), ctx.arming.objectPaintSpacing, ctx.arming.placementRotation, layout);
  }

  private lay(cells: readonly MacroCoord[], ctx: ToolContext): void {
    if (this.slots) this.land(this.slots.add(cells), ctx);
  }

  private land(slots: readonly BatchSlot[], ctx: ToolContext): void {
    for (const slot of slots) {
      const landing = landPlacement(ctx, slotObject(slot, ctx), slot.item);
      if ('placed' in landing) this.placed++;
      else this.refusals.push(landing.refused);
    }
  }

  /** Lays what the spots still hold back, then closes the stroke into one undo step under the map's
   *  post-stroke rules and says what it skipped: how many spots, or, where nothing was laid, why the
   *  first was refused. True when it laid something. */
  private finish(ctx: ToolContext): boolean {
    const stroke = this.stroke;
    if (!stroke) return false;
    if (this.slots) this.land(this.slots.flush(), ctx);
    const violations = this.placed > 0 ? stroke.commit() : [];
    if (this.placed === 0) stroke.rollback();
    const first = this.refusals[0]?.[0] ?? violations[0];
    if (this.placed === 0 && first) ctx.notify(violationToast(ctx.t, first), 'warning');
    else if (this.refusals.length > 0) ctx.notify(ctx.t('objects.paint_skipped', { n: this.refusals.length }), 'info');
    const laid = this.placed > 0;
    this.reset();
    return laid;
  }

  private reset(): void {
    this.stroke = null;
    this.slots = null;
    this.placed = 0;
    this.refusals = [];
  }

  private previewPath(cells: readonly MacroCoord[], ctx: ToolContext): void {
    this.preview(this.planned(ctx, pathLayout(joinedLink(ctx.arming)), cells), ctx);
  }

  /** Every spot a stroke of `cells` would lay under `layout`. */
  private planned(ctx: ToolContext, layout: BatchLayout, cells: readonly MacroCoord[]): BatchSlot[] {
    const slots = this.slotsFor(ctx, layout);
    return [...slots.add(cells), ...slots.flush()];
  }

  /** The figure's spots over the map: the ones the rules take washed and standing, the refused ones
   *  in the warning tint, judged in the order the release lands them, each with those before it laid. */
  private preview(slots: readonly BatchSlot[], ctx: ToolContext): void {
    const taken: PlacedObject[] = [];
    const refused: MacroCoord[] = [];
    const landings = landingPlan(ctx, slots.map((slot, i) => ({ obj: slotObject(slot, ctx, `__paint_${i}__`), item: slot.item })));
    landings.forEach((landing, i) => {
      if ('placed' in landing) taken.push(landing.placed);
      else refused.push(...slotCells(slots[i]!));
    });
    const cells = taken.flatMap((obj) => slotCells({ item: getCatalogItem(obj.catalogId)!, anchor: obj.position, rotation: obj.rotation as Rotation }));
    if (taken.length === 0) {
      ctx.overlay.showGhost(cellSet(PLACEMENT_GRID, refused), { placement: true, valid: false });
      ctx.overlay.showGroupPlacementGhost([], false);
      return;
    }
    const { tiles, members } = ghostParts(taken);
    ctx.overlay.showGhost(cellSet(PLACEMENT_GRID, cells), { placement: true, valid: true, tiles }, undefined,
      refused.map((c) => ({ ...c, grid: PLACEMENT_GRID })));
    ctx.overlay.showGroupPlacementGhost(members, true);
  }
}
