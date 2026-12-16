/*
 * The command sequences behind removing, moving, rotating and peeling one block: validate, execute, and
 * collapse into a single undo step. A table carries what stands on its top through a move and a turn
 * (`carry.ts`).
 *
 * A rotation is a remove plus a place of the same id, so it has to collapse or undo would stop
 * between them. The result carries the spin the caller animates: an animation belongs to a view,
 * and this runs below one.
 */
import { quartersBetween } from '../../core/base/coords';
import { removeObjectCommand } from '../../core/model/command-build';
import { turnRotation, type MacroCell, type PlacedObject, type GridState, type Refusal, type Rotation } from '../../core/model/types';
import type { CommandExecutor } from '../../core/commands/command-executor';
import { snapHalf, type Rect } from '../../core/grid/rect';
import { peelCommand } from '../placement/terrain-peel';
import { planObjectMove, planObjectRotation, shiftedObject } from '../placement/probe';
import { stripCoatingsFor } from '../placement/coatings';
import { getCatalogItem } from '../../state/catalog/catalog';
import { hasHalfStep, objectRect } from '../../state/objects/object-geometry';
import { ridersOn } from '../../state/objects/table-top';
import { applyGroupTransform } from './carry';

interface ActionResult {
  ok: boolean;
  /** The refused command, for the caller to report. Null on success and on a no-op. */
  refusal: Refusal | null;
}

/** `spin` is the turn the caller animates when it succeeded. */
export interface RotateResult extends ActionResult {
  spin?: { from: number; to: number };
}

/**
 * Can this object be picked up and dropped on an arbitrary cell? Locked objects (landmarks) must
 * be refused here: a move is a self-overlap-excluded PlaceObject, which the locked-object rule does not gate,
 * so waiting for a rejection would silently relocate it.
 *
 * Bridges (waterSpan) and ramps (heightDrop) can move: their drop goes through the same
 * trait-validated plan as a fresh placement, which snaps the command onto the nearest legal span
 * at the drop point — a drop with no span to snap to is refused and the object stays put. What
 * they cannot do is rotate (the span decides the facing), which is the rotate path's own gate.
 *
 * One owner of the fact: the press that arms a drag and the cursor that promises one must agree.
 */
export function isDraggableObject(obj: PlacedObject): boolean {
  if (obj.locked) return false;
  return !!getCatalogItem(obj.catalogId);
}

/** Remove one placed object as a single undo step. */
export function removeObject(executor: CommandExecutor, obj: PlacedObject): ActionResult {
  const cmd = removeObjectCommand(obj);
  return executor.transaction({}, (tx): ActionResult => {
    const res = executor.execute(cmd);
    if (!res.success) return { ok: false, refusal: { cmd, errors: res.errors } };
    tx.commit();
    return { ok: true, refusal: null };
  });
}

/**
 * Rotate `obj` to `angle`, validating the rotated footprint first. On success it collapses the
 * remove+place into one undo step and returns `spin` (kept separate from the logical angle so a
 * caller can spin +90° past 360 for a consistent clockwise direction). On refusal it leaves the
 * object untouched and returns the refusal.
 */
export function rotateObject(
  executor: CommandExecutor,
  state: GridState,
  obj: PlacedObject,
  angle: Rotation,
  spin: { from: number; to: number },
): RotateResult {
  const riders = ridersOn(state, obj);
  if (riders.length > 0) {
    // The table turns where it stands and what stands on it turns with its top, as one body.
    const turned = { ...obj, rotation: angle };
    const quarters = quartersBetween(obj.rotation, angle);
    const before = objectRect(obj), after = objectRect(turned);
    const res = applyGroupTransform(executor, state, [obj, ...riders], (o) =>
      (o.id === obj.id ? turned : turnedOnTop(state, o, before, after, quarters)));
    return res.moved > 0 ? { ok: true, refusal: null, spin } : { ok: false, refusal: res.refusal };
  }
  const { cmd, errors } = planObjectRotation(executor, state, obj, angle);
  if (errors.length > 0) return { ok: false, refusal: { cmd, errors } };
  return executor.transaction({}, (tx): RotateResult => {
    executor.execute(removeObjectCommand(obj));
    executor.execute(cmd);
    // Collapse the remove+place into one undo step (rotate is one action).
    tx.commit();
    return { ok: true, refusal: null, spin };
  });
}

/**
 * `rider` carried by its table's top through `quarters` clockwise quarter turns, the table's footprint
 * turning from `before` to `after`: the rider's footprint keeps its place on the top, and its facing
 * turns with it where its item turns.
 */
function turnedOnTop(state: GridState, rider: PlacedObject, before: Rect, after: Rect, quarters: number): PlacedObject {
  const r = objectRect(rider);
  // The rider's centre in the top's own frame, turned a quarter at a time: (u, v) on a W by H top
  // lands at (H - v, u) on the H by W top.
  let u = r.x + r.w / 2 - before.x, v = r.y + r.h / 2 - before.y, w = before.w, h = before.h;
  for (let i = 0; i < quarters; i++) [u, v, w, h] = [h - v, u, h, w];
  const item = getCatalogItem(rider.catalogId);
  const rotation = item?.rotatable ? turnRotation(rider.rotation, quarters) : rider.rotation;
  const size = objectRect({ ...rider, rotation });
  const snap = (c: number): number => (item && hasHalfStep(item) ? snapHalf(c) : Math.round(c));
  const position = { x: snap(after.x + u - size.w / 2), y: snap(after.y + v - size.h / 2) };
  return shiftedObject(state, { ...rider, rotation, position }, 0, 0);
}

/**
 * Move `obj` so its anchor lands on (x, y), as a single undo step: lift it, coat over any road the
 * destination covers as placing the item fresh would, and place it, so undo puts the road back with
 * the object. Judged on the snapped destination: a drop whose snapped pose is the current one is a
 * no-op (`ok: false`, no refusal), and a refused one leaves the object where it stood.
 */
export function moveObject(
  executor: CommandExecutor, state: GridState, obj: PlacedObject, x: number, y: number,
): ActionResult {
  const riders = ridersOn(state, obj);
  if (riders.length > 0) {
    // A table moves with what stands on its top, all of it by the table's own step.
    const dx = x - obj.position.x, dy = y - obj.position.y;
    if (dx === 0 && dy === 0) return { ok: false, refusal: null };
    const res = applyGroupTransform(executor, state, [obj, ...riders], (o) => shiftedObject(state, o, dx, dy));
    return { ok: res.moved > 0, refusal: res.refusal };
  }
  const { cmd, errors, preview } = planObjectMove(executor, state, obj, x, y);
  if (preview.position.x === obj.position.x && preview.position.y === obj.position.y
      && preview.rotation === obj.rotation) return { ok: false, refusal: null };
  if (errors.length > 0) return { ok: false, refusal: { cmd, errors } };
  return executor.transaction({}, (tx): ActionResult => {
    executor.execute(removeObjectCommand(obj));
    stripCoatingsFor(executor, state, cmd.object);
    executor.execute(cmd);
    tx.commit();
    return { ok: true, refusal: null };
  });
}

/** Peel one terrain layer at (x,y) as a single undo step. No-op (`ok: false`) if nothing to peel. */
export function peelTerrain(executor: CommandExecutor, x: number, y: number, cell: MacroCell | null): ActionResult {
  const cmd = peelCommand(x, y, cell);
  if (!cmd) return { ok: false, refusal: null };
  return executor.transaction({}, (tx): ActionResult => {
    const res = executor.execute(cmd);
    if (!res.success) return { ok: false, refusal: { cmd, errors: res.errors } };
    tx.commit();
    return { ok: true, refusal: null };
  });
}
