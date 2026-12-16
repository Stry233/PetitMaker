/**
 * Drag-to-move as an edit: the session a press on a selected object begins, which previews the drop
 * as the pointer travels and commits it on release (one object as an atomic remove and place, a
 * plural selection as one group move), or reports why it was refused. A copy drag (Ctrl, EDIT-60)
 * carries a copy of the selection instead and places it whole, leaving the originals; of a placed
 * blueprint selected whole it lays a copy as its placement does. The pointer
 * side keeps the drag threshold and reads the map point under the pointer; everything the drop
 * means is here.
 */
import type { CommandExecutor } from '../../../core/commands/command-executor';
import type { GridState, MacroCoord, PlacedObject, Refusal } from '../../../core/model/types';
import type { GridCellRef, MapPoint } from '../../../core/grid/grids';
import { mixedCellSet } from '../../../core/grid/grids';
import { bodyCells } from '../../../core/grid/footprint';
import { cellAtPoint, halfPoint } from '../../../core/grid/pointer';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { groupMembers, selectedObjectIds, type BlockRef } from '../../../state/selection/selection';
import { getPlacedObjectSize, hasHalfStep, resolveAnchor, snapsOwnPlacement } from '../../../state/objects/object-geometry';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { planObjectMove } from '../../placement/probe';
import { moveObject } from '../../objects/actions';
import { moveGroup, planGroupMove } from '../../objects/group-actions';
import { holdsRiders, withRiders } from '../../../state/objects/table-top';
import type { ToolOverlay } from '../runtime/view-seam';
import type { NoticeTone } from '../runtime/types';
import type { Translate } from '../../../i18n/keys';
import type { Arrangement } from '../../../state/selection/clipboard';
import { copyArrangement, pasteArrangement, planPaste, type PasteDoor } from '../../objects/arrangement';
import { reportPaste, showCopyGhost } from './paste';
import type { PlacementDrag } from '../blueprint/channel';
import { showBlueprintGhost } from '../blueprint/blueprint-tool';

/** What a drag reads and writes outside the map: the session's map, executor and selection, and the
 *  channel a refusal is reported on. */
interface ObjectDragPort {
  state(): GridState | null;
  executor(): CommandExecutor | null;
  selection(): readonly BlockRef[];
  /** Selects what a drop moved or placed; the drop's undo step carries it. */
  setSelection(blocks: BlockRef[]): void;
  report(refusal: Refusal | null | undefined): void;
  /** Says what a copy drag left out, in `t`'s words. */
  notify(text: string, tone: NoticeTone): void;
  t: Translate;
  /** The drag of a blueprint placement the selection holds, which moves it whole; absent or null,
   *  a drag lifts the objects alone. */
  placementDrag?(): PlacementDrag | null;
}

/** The view a preview draws on and a drop plays its landing cue in. */
interface ObjectDragView {
  overlay: Pick<ToolOverlay, 'showGhost' | 'showObjectMove' | 'showGroupPlacementGhost'>;
  plopObject(id: string): void;
}

/** The ids a drag anchored on `anchorId` carries, or null when it carries that object alone:
 *  the whole selection, when it is plural and the anchor belongs to it. */
function groupDragIds(sel: readonly BlockRef[], anchorId: string): string[] | null {
  if (sel.length < 2) return null;
  const ids = selectedObjectIds(sel);
  return ids.length > 1 && ids.includes(anchorId) ? ids : null;
}

/** The ids a move anchored on `anchorId` carries as a body, or null for that object alone: the plural
 *  selection it belongs to, or the anchor by itself when it is a table something stands on, which
 *  the group move carries with it. */
function bodyDragIds(gs: GridState, sel: readonly BlockRef[], anchor: PlacedObject): string[] | null {
  return groupDragIds(sel, anchor.id) ?? (holdsRiders(gs, anchor) ? [anchor.id] : null);
}

/**
 * `obj`'s anchor at map point `point` plus `offset`: the one seam the press (offset {0,0}, to
 * capture the grab), the live preview and the drop all resolve through
 * (`state/objects/object-geometry:resolveAnchor`), so none of the three can land on a different cell for
 * the same pointer read. Reads the point at `obj`'s own item's granularity: the half-cell point for
 * a halfStep item, the placement cell otherwise. Falls back to the plain whole-cell
 * reading when `obj`'s catalog item is unknown (a corrupt catalogId).
 *
 * Not used for a body move, which travels by the pointer's own travel (`groupDelta`).
 */
function objectPointerAnchor(obj: PlacedObject, point: MapPoint, offset: MacroCoord): MacroCoord {
  const whole = cellAtPoint(point, PLACEMENT_GRID);
  const item = getCatalogItem(obj.catalogId);
  if (!item) return { x: Math.round(whole.x + offset.x), y: Math.round(whole.y + offset.y) };
  const half = hasHalfStep(item) ? halfPoint(point) : undefined;
  return resolveAnchor(item, whole, half, offset);
}

/** Whether a body of `objects` travels in half cells: every one of them stands on half cells and
 *  none snaps its own placement, so a half step pushes none of them off its grid. Any other body
 *  travels by whole cells, which keeps each member on the cells it stood on. */
function bodyStepsInHalves(objects: readonly Pick<PlacedObject, 'catalogId'>[]): boolean {
  return objects.every((o) => {
    const item = getCatalogItem(o.catalogId);
    return item !== undefined && hasHalfStep(item) && !snapsOwnPlacement(item);
  });
}

export class ObjectDragSession {
  /** The object the session moves, from `begin` until the drop or a cancel. */
  objectId: string | null = null;
  // Where the object's top-left sits relative to the grabbed cell, so the object follows the
  // pointer from where it was picked up (not snapped by its top-left corner).
  private grabOffsetX = 0;
  private grabOffsetY = 0;
  /** The map point a body drag was pressed on, and whether the body travels in half cells
   *  (`bodyStepsInHalves`). */
  private bodyPress: MacroCoord = { x: 0, y: 0 };
  private bodyInHalves = false;
  // The (groupIds, dx, dy) or (id, anchor) key the preview last recomputed for: a pointer move that
  // lands on the same cell as the previous one changes nothing about the ghost, so this skips
  // re-running the group's O(members) validity re-check and rebuilding the ghost geometry.
  private lastGhostKey: string | null = null;
  /** A copy drag's arrangement and where its outline stood when it was picked up. */
  private copy: { arrangement: Arrangement; origin: MacroCoord } | null = null;
  /** A held blueprint placement the drag moves whole or, with `copy`, lays a copy of
   *  (`ObjectDragPort.placementDrag`): the drag it offers, the frame's top-left it stood at and the
   *  placement cell the press grabbed. */
  private placement: { drag: PlacementDrag; from: MacroCoord; grab: MacroCoord; copy: boolean } | null = null;

  constructor(private readonly port: ObjectDragPort) {}

  /** Begins a move of the selection anchored on `anchorId`, grabbed at map point `grab`, or at
   *  `fallback` (the pressed cell) when no view reads the pointer. Returns whether it began. */
  begin(anchorId: string, grab: MapPoint | null, fallback: MacroCoord, copy = false): boolean {
    const gs = this.port.state();
    const obj = gs?.objects.get(anchorId);
    if (!gs || !obj) return false;
    this.copy = null;
    this.placement = null;
    // A placement just laid moves whole, its terrain with its objects, never its objects alone.
    if (!copy && this.beginPlacement(grab, fallback, { object: anchorId })) return true;
    if (copy) {
      const taken = copyArrangement(gs, groupDragIds(this.port.selection(), anchorId) ?? [anchorId]);
      if (!taken.arrangement) return false;
      this.copy = { arrangement: taken.arrangement, origin: taken.origin };
    }
    this.objectId = anchorId;
    // The grab offset, at the same granularity the preview and the drop read the pointer at
    // (offset {0,0}: nothing is grabbed yet): half-cell for a halfStep item, so a grab
    // anywhere on its half-covered footprint drags true, whole otherwise.
    const pressAnchor = grab ? objectPointerAnchor(obj, grab, { x: 0, y: 0 }) : fallback;
    this.grabOffsetX = obj.position.x - pressAnchor.x;
    this.grabOffsetY = obj.position.y - pressAnchor.y;
    const body = this.copy?.arrangement.members
      ?? withRiders(gs, groupMembers(gs, bodyDragIds(gs, this.port.selection(), obj) ?? [anchorId]));
    // Without a pointer read the press is the middle of its cell, and the travel is in whole cells.
    this.bodyInHalves = grab !== null && bodyStepsInHalves(body);
    this.bodyPress = grab ?? { x: fallback.x + 0.5, y: fallback.y + 0.5 };
    this.lastGhostKey = null;
    return true;
  }

  /** Whether a press armed a move, until the drop or a cancel. */
  get armed(): boolean { return this.objectId !== null || this.placement !== null; }

  /** Begins a move of the placed blueprint group the selection is, or with `copy` a copy drag of it,
   *  pressed on its object `on.object` or, without one, on cell `fallback` of its frame. Returns
   *  whether it began. */
  beginPlacement(grab: MapPoint | null, fallback: MacroCoord, on: { object?: string } = {}, copy = false): boolean {
    const drag = this.port.placementDrag?.() ?? null;
    const press = grab ? cellAtPoint(grab, PLACEMENT_GRID) : fallback;
    const from = drag?.held(this.port.selection(), on.object !== undefined ? { object: on.object } : { cell: press }) ?? null;
    if (!drag || !from) return false;
    this.objectId = on.object ?? null;
    this.copy = null;
    this.placement = { drag, from, grab: press, copy };
    this.lastGhostKey = null;
    return true;
  }

  /** Ends the session without committing anything. */
  cancel(): void {
    this.objectId = null;
    this.copy = null;
    this.placement = null;
  }

  /** Where the dragged group `p`'s frame stands with the pointer at `point`. */
  private placementAt(p: { from: MacroCoord; grab: MacroCoord }, point: MapPoint): MacroCoord {
    const { from, grab } = p;
    const cell = cellAtPoint(point, PLACEMENT_GRID);
    return { x: from.x + cell.x - grab.x, y: from.y + cell.y - grab.y };
  }

  /** Draws the drop the pointer at `point` would make: the footprint wash and the moved bodies,
   *  tinted by whether the drop would be accepted. */
  preview(view: ObjectDragView, point: MapPoint): void {
    const gs = this.port.state();
    const executor = this.port.executor();
    if (this.placement) {
      const at = this.placementAt(this.placement, point);
      const ghostKey = `placement|${at.x}|${at.y}`;
      if (ghostKey === this.lastGhostKey) return;
      this.lastGhostKey = ghostKey;
      const plan = this.placement.drag.preview(at, this.placement.copy);
      if (plan) showBlueprintGhost(view.overlay, plan);
      return;
    }
    const obj = this.objectId ? gs?.objects.get(this.objectId) : undefined;
    if (!obj || !executor || !gs) return;
    if (this.copy) {
      const { dx, dy } = this.groupDelta(point);
      const ghostKey = `copy|${dx}|${dy}`;
      if (ghostKey === this.lastGhostKey) return;
      this.lastGhostKey = ghostKey;
      const { arrangement, origin } = this.copy;
      const plan = planPaste(executor.getRegistry(), gs, arrangement, { x: origin.x + dx, y: origin.y + dy });
      showCopyGhost(view.overlay, plan.objects, plan.valid);
      return;
    }
    const groupIds = bodyDragIds(gs, this.port.selection(), obj);
    if (groupIds) {
      const { dx, dy } = this.groupDelta(point);
      const ghostKey = `${groupIds.join(',')}|${dx}|${dy}`;
      if (ghostKey === this.lastGhostKey) return;
      this.lastGhostKey = ghostKey;
      // A group is judged as a group: every member's destination, with the whole group lifted (so
      // a row sliding along itself is not a collision), and one tint for all of them.
      const { valid, members, landed } = planGroupMove(executor, gs, groupIds, dx, dy);
      const cells: (MacroCoord | GridCellRef)[] = members.flatMap((m) => {
        const size = getPlacedObjectSize(m);
        return bodyCells({ x: m.position.x + dx, y: m.position.y + dy, ...size });
      });
      view.overlay.showGhost(mixedCellSet(PLACEMENT_GRID, cells), { placement: true, valid });
      // Each member keeps the destination the delta gives it and takes the elevation its plan
      // resolved (half-cell anchors and terrain-snapped items).
      view.overlay.showObjectMove(members.map((m, i) => (
        { ...m, position: { x: m.position.x + dx, y: m.position.y + dy }, elevation: landed[i]!.elevation }
      )), valid);
      return;
    }
    // The pointer read at the dragged item's own granularity (half-cell for a halfStep ramp or
    // bridge), so the drag steps in half cells too; a whole-cell read would floor away exactly the
    // sub-cell motion a halfStep item needs.
    const anchor = objectPointerAnchor(obj, point, this.soloOffset(obj));
    const ghostKey = `${obj.id}|${anchor.x}|${anchor.y}`;
    if (ghostKey === this.lastGhostKey) return;
    this.lastGhostKey = ghostKey;
    // The preview geometry, which for a bridge or ramp is the span the trait snapped to, not the
    // cell under the pointer; a refused plan never snapped, so it still stands at the pointer.
    const plan = planObjectMove(executor, gs, obj, anchor.x, anchor.y);
    const valid = plan.errors.length === 0;
    const at = plan.preview;
    const size = getPlacedObjectSize(at);
    view.overlay.showGhost(mixedCellSet(PLACEMENT_GRID, bodyCells({ ...at.position, ...size })), { placement: true, valid });
    view.overlay.showObjectMove([at], valid);
  }

  /** Commits the drop at map point `point` and ends the session. */
  commit(view: ObjectDragView, point: MapPoint): void {
    const movedId = this.objectId;
    const copy = this.copy;
    const placement = this.placement;
    this.objectId = null;
    this.copy = null;
    this.placement = null;
    if (placement) {
      const at = this.placementAt(placement, point);
      if (at.x === placement.from.x && at.y === placement.from.y) return;
      if (placement.copy) placement.drag.copy(at);
      else placement.drag.move(at);
      return;
    }
    const gs = this.port.state();
    const executor = this.port.executor();
    const obj = movedId ? gs?.objects.get(movedId) : undefined;
    if (!obj || !gs || !executor) return;

    if (copy) {
      const { dx, dy } = this.groupDelta(point);
      if (dx === 0 && dy === 0) return;
      const door: PasteDoor = {
        state: gs, registry: executor.getRegistry(),
        execute: (cmd) => executor.execute(cmd), beginStroke: () => executor.beginStroke(),
      };
      const at = { x: copy.origin.x + dx, y: copy.origin.y + dy };
      const capped = planPaste(door.registry, gs, copy.arrangement, at).capped;
      const res = pasteArrangement(door, copy.arrangement, at, (placed) => view.plopObject(placed.id));
      this.port.report(res.refusal);
      const laid = [...res.placed, ...res.merged];
      if (laid.length === 0) return;
      reportPaste({ ...res, nearby: false, noRoom: false, capped }, this.port.t, this.port.notify);
      // The copy, with the same objects it merged into, becomes the selection, so the next Ctrl+drag
      // carries the pattern on.
      this.port.setSelection(laid.map((id) => ({ kind: 'object', id })));
      return;
    }

    const groupIds = bodyDragIds(gs, this.port.selection(), obj);
    if (groupIds) {
      const { dx, dy } = this.groupDelta(point);
      if (dx === 0 && dy === 0) return;
      // The whole selection travels by the drag's delta, all-or-nothing. Every member lands (a move
      // never turns anything), so each gets the squash cue a single placement plays, requested as
      // its own placement command is about to run: the group is lifted before any of it is placed,
      // so there is no earlier moment where the destination body exists to animate. The members
      // keep their ids, so the selection still names them.
      const res = moveGroup(executor, gs, groupIds, { dx, dy }, (member) => view.plopObject(member.id));
      this.port.report(res.refusal);
      return;
    }

    // The same anchor resolution the preview used, so a halfStep object's drop lands on the half
    // grid it was dragged to.
    const anchor = objectPointerAnchor(obj, point, this.soloOffset(obj));
    const res = moveObject(executor, gs, obj, anchor.x, anchor.y);
    this.port.report(res.refusal);
    if (!res.ok) return;
    // The selection follows the moved object's new geometry. setSelection, never toggle: Ctrl
    // pressed mid-drag would otherwise deselect the object just moved.
    this.port.setSelection([{ kind: 'object', id: obj.id }]);
  }

  /** How far a body drag at `point` moves every member: the pointer's travel since the press,
   *  rounded to the body's nearest step (half a cell for a body that stands on half cells
   *  throughout, a cell otherwise), so the body is never more than half a step from the pointer
   *  and a press that has not moved is no move wherever in a cell it fell. */
  private groupDelta(point: MapPoint): { dx: number; dy: number } {
    const step = this.bodyInHalves ? 0.5 : 1;
    const travel = (to: number, from: number): number => Math.round((to - from) / step) * step;
    return { dx: travel(point.x, this.bodyPress.x), dy: travel(point.y, this.bodyPress.y) };
  }

  /**
   * The pointer offset the solo drag resolves its anchor with. A snapping item (bridge or ramp) has
   * no grab to preserve: the trait detects a gap or cliff near the position it is handed, so what
   * the pointer names is a probe anchor and what the object carries is the snapped footprint's
   * top-left (`snapsOwnPlacement`). Tracking the top-left rigidly would hand the judge a cell a
   * whole span away from the ghost being aimed, so the offset is zeroed and the pointer names the
   * cliff directly, as a fresh placement's does.
   */
  private soloOffset(obj: PlacedObject): MacroCoord {
    return snapsOwnPlacement(getCatalogItem(obj.catalogId))
      ? { x: 0, y: 0 }
      : { x: this.grabOffsetX, y: this.grabOffsetY };
  }
}
