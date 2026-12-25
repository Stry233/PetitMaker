/*
 * Group edits: move, rotate, flip and delete a whole selection.
 *
 * Move, rotate and flip are geometric, so they are all-or-nothing and name the member that refused —
 * a half-applied move leaves an arrangement nobody asked for. Delete removes what it can and
 * reports the rest, so selecting everything and pressing delete clears the map and keeps the landmarks.
 *
 * `groupMembers` re-resolves ids every time: another path may have removed one since the
 * selection was built.
 */
import { TOOL_REFUSALS, type ToolRefusalId } from './refusals';
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';
import { type GridState, type MacroCoord, type PlacedObject, type Refusal, type ValidationError, turnRotation } from '../../core/model/types';
import type { CommandExecutor } from '../../core/commands/command-executor';
import { getFootprint } from '../../core/grid/footprint';
import { movedObject, probeWith, probeWithout, shiftedObject } from '../placement/probe';
import { getCatalogItem } from '../../state/catalog/catalog';
import { objectRect } from '../../state/objects/object-geometry';
import { roadLookup } from '../../state/objects/object-index';
import { groupBounds, groupMembers } from '../../state/selection/selection';
import { carriedOnTop, ridersAmong, seatsOnPartTops, withRiders } from '../../state/objects/table-top';
import { applyGroupTransform, NOTHING, type GroupOpResult, type GroupPlaceHook } from './carry';
import type { GroupRotation } from './group-rotation';
import { removeObject } from './actions';
import { PLACEMENT_GRID } from '../../core/game/profile';
import { evidenceOn } from '../../core/grid/grids';
import { turnedRoadCorners } from '../../core/domain/edge-cut/road-cut-states';
import type { RoadLookup } from '../../core/domain/edge-cut/road-lookup';
import { quartersBetween, type FlipTurn, type Orientation } from '../../core/base/coords';
import { orientedFacing } from '../../core/domain/terrain/facing';

/** Group membership and bounds live with the selection; the group's callers read them here too. */
export { groupBounds,  };

/** The objects `ids` names that still stand, with everything standing on a table among them: the body
 *  every group edit moves, turns, flips or deletes. */
function carriedMembers(state: GridState, ids: readonly string[]): PlacedObject[] {
  return withRiders(state, groupMembers(state, ids));
}

/** Move every member of `ids` by `delta`. Stale ids are skipped; see `applyGroupTransform` for
 *  the ordering and the all-or-nothing contract. `onWillPlace` fires for every member (a move never
 *  turns anything, so there is no "carried vs spun" distinction here — see `rotateGroup`). */
export function moveGroup(
  executor: CommandExecutor, state: GridState, ids: readonly string[], { dx, dy }: { dx: number; dy: number },
  onWillPlace?: GroupPlaceHook,
): GroupOpResult {
  return applyGroupTransform(
    executor,
    state,
    carriedMembers(state, ids),
    (obj) => shiftedObject(state, obj, dx, dy),
    onWillPlace,
  );
}

/**
 * The corner cuts each cut member of `members` stores once the body has turned by `o`, by id, read
 * before anything moves: a road tile's cut turns with the tiles of the body joined to it
 * (`turnedRoadCorners`), and one whose turned join gives it no such cut arrives whole.
 */
function turnedCuts(state: GridState, members: readonly PlacedObject[], o: Orientation): Map<string, PlacedObject['corners']> {
  const roads = roadLookup(state);
  const ids = new Set(members.map((m) => m.id));
  const carried: RoadLookup = (x, y) => {
    const road = roads(x, y);
    return road && ids.has(road.id) ? road : null;
  };
  return new Map(members.filter((m) => m.corners).map((m) => [m.id, turnedRoadCorners(roads, carried, m, o)]));
}

/** `obj` with the corners `cuts` holds for it, and none where it holds none. */
function withCuts<T extends PlacedObject>(obj: T, cuts: ReadonlyMap<string, PlacedObject['corners']>): T {
  const { corners: _held, ...rest } = obj;
  const corners = cuts.get(obj.id);
  return (corners ? { ...rest, corners } : rest) as T;
}

/** A single 90 degree step: +1 clockwise, -1 counter-clockwise. */
export type QuarterTurn = 1 | -1;

/**
 * The pivot of a group rotation, doubled to stay integral: `s2 = 2(cx + cy)`, `t2 = 2(cy - cx)`
 * about the centre of the selection's macro bounding box. A turn moves the whole footprint, so a
 * member's anchor shifts by its own height (clockwise) or width; turning the anchor alone drifts
 * non-square members outward. When the box's width + height is odd the centre is half a cell off the
 * grid and the arrangement is nudged onto it; the nudge keys on the box's aspect, which swaps every
 * turn, so four turns return every member to its exact start.
 */
interface RotationPivot { s2: number; t2: number }

function rotationPivot(members: readonly PlacedObject[], turn: QuarterTurn): RotationPivot {
  const { minX, minY, maxX, maxY } = groupBounds(members);
  const s2 = minX + maxX + minY + maxY, t2 = minY + maxY - minX - maxX;
  if (s2 % 2 === 0) return { s2, t2 };
  // Odd extents sum: the aspect decides the half-cell nudge, and the box is never square here (a
  // square box sums even). The two directions are inverses, so a turn and its opposite cancel.
  const wide = maxX - minX > maxY - minY ? 1 : -1;
  return { s2: s2 - wide * turn, t2: t2 + wide };
}

function rotatedAnchor(obj: PlacedObject, pivot: RotationPivot, turn: QuarterTurn): MacroCoord {
  const { x, y, w, h } = objectRect(obj);
  const s = pivot.s2 / 2, t = pivot.t2 / 2;
  return turn === 1 ? { x: s - y - h, y: t + x } : { x: y - t, y: s - x - w };
}

/** The refusal of a spanning member a group turn cannot carry (`TOOL_REFUSALS`). */
function spanRefusal(obj: PlacedObject): ValidationError {
  const { x, y, w, h } = objectRect(obj);
  return {
    ruleId: 'V-ROTATE-SPAN' satisfies ToolRefusalId, message: TOOL_REFUSALS['V-ROTATE-SPAN'],
    ...evidenceOn(PLACEMENT_GRID, getFootprint(x, y, w, h)),
  };
}

/** Whether `obj` refuses to turn with a group: it cannot turn on its own and its footprint is not
 *  square, so carrying it round would change the group's shape (a bridge, a ramp). */
function cannotTurnWithGroup(obj: PlacedObject): boolean {
  const rect = objectRect(obj);
  return !getCatalogItem(obj.catalogId)?.rotatable && rect.w !== rect.h;
}

/**
 * Visual hook for a group rotation, invoked once with the whole turn after every member has landed
 * — not per member like `GroupPlaceHook`. A rigid rotation is one body turning about one point, so
 * it is one tween: one pivot, one sweep, one clock over every member (see `view/shared/motion/group-arc.ts`). A
 * per-member hook could not share a clock, and a stagger here would dissolve the one-body reading.
 *
 * Never invoked for a refused rotation: the transform is all-or-nothing, so there is nothing to
 * animate. `rotateGroup` is the only place that knows the pivot (including the half-cell nudge), so
 * it hands the caller the finished spec rather than the pieces to rebuild one from.
 */
type GroupRotateHook = (turn: GroupRotation) => void;

/**
 * Turn the selection as one rigid body about the centre of its macro bounding box; a rotatable
 * member's rotation advances by the same 90 degrees. Stale ids are skipped; ordering and the
 * all-or-nothing contract are `applyGroupTransform`'s.
 *
 * A non-rotatable square member is carried (position turns, facing stays). A non-rotatable
 * non-square member (the bridges, ramps and landmarks, including every halfStep item) refuses the whole
 * rotation by name, since the box would change shape every turn; so `rotationPivot` only ever sees
 * integral doubled coordinates. A locked member refuses through V-LOCK-02, as does any illegal
 * landing.
 */
export function rotateGroup(
  executor: CommandExecutor, state: GridState, ids: readonly string[], quarterTurns: QuarterTurn,
  onRotate?: GroupRotateHook,
): GroupOpResult {
  const members = carriedMembers(state, ids);
  if (members.length === 0) return NOTHING;
  const span = members.find(cannotTurnWithGroup);
  if (span) {
    return { moved: 0, blockedBy: span.id, refusal: { cmd: removeObjectCommand(span), errors: [spanRefusal(span)] } };
  }
  const pivot = rotationPivot(members, quarterTurns);
  // A tile's corner cut turns with its cell, as the map under it would.
  const cuts = turnedCuts(state, members, { quarters: quarterTurns });
  const res = applyGroupTransform(executor, state, members, (obj) => {
    const { x, y } = rotatedAnchor(obj, pivot, quarterTurns);
    const turns = getCatalogItem(obj.catalogId)?.rotatable ?? false;
    return withCuts({
      ...movedObject(state, obj, x, y),
      rotation: turns ? turnRotation(obj.rotation, quarterTurns) : obj.rotation,
    }, cuts);
  });
  // The turn as one animation spec, handed over once the whole body has landed. `members` still
  // holds the objects as they were, so the pre-rotation footprint centres are read from here: the
  // commands have already applied, and a view's own geometry stands at the destination, so where
  // each member came from is the one thing it cannot look up for itself.
  if (res.moved > 0 && onRotate) {
    onRotate({
      pivot: { x: (pivot.s2 - pivot.t2) / 4, y: (pivot.s2 + pivot.t2) / 4 },
      sweepDeg: quarterTurns * 90,
      members: members.map((obj) => {
        const rect = objectRect(obj);
        return {
          id: obj.id,
          from: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
          spun: getCatalogItem(obj.catalogId)?.rotatable ?? false,
        };
      }),
    });
  }
  return res;
}

/**
 * Flip the selection as one rigid body about the centre of its macro bounding box, as `flip` asks. A
 * mirror or a half turn never changes the box's shape, so every member's footprint lands on its own
 * mirror; its facing and corner cuts take the mirrored side as a blueprint's do
 * (`core/domain/terrain/facing.ts:orientedFacing`), since the game never mirrors an item's art. For the
 * same reason what stands on a table whose top is part of its footprint keeps its place on that top,
 * which lies where the table's facing puts it and not at its mirror. Stale ids are
 * skipped; ordering and the all-or-nothing contract are `applyGroupTransform`'s, so a member landing
 * where the rules refuse it, a bridge or ramp left off its span included, refuses the whole flip.
 */
export function flipGroup(
  executor: CommandExecutor, state: GridState, ids: readonly string[], flip: FlipTurn, onFlip?: GroupRotateHook,
): GroupOpResult {
  const members = carriedMembers(state, ids);
  if (members.length === 0) return NOTHING;
  const { minX, minY, maxX, maxY } = groupBounds(members);
  const half = flip.quarters === 2;
  const cuts = turnedCuts(state, members, flip);
  const flipped = (obj: PlacedObject): PlacedObject => {
    const { x, y, w, h } = objectRect(obj);
    return withCuts({
      ...movedObject(state, obj, flip.mirror !== half ? minX + maxX - x - w : x, half ? minY + maxY - y - h : y),
      rotation: orientedFacing(obj.rotation, getCatalogItem(obj.catalogId), flip),
    }, cuts);
  };
  const seats = seatsOnPartTops(members);
  const res = applyGroupTransform(executor, state, members, (obj) => {
    const table = seats.get(obj.id);
    if (!table) return flipped(obj);
    const to = flipped(table);
    const { position, rotation } = carriedOnTop(obj, objectRect(table), objectRect(to), quartersBetween(table.rotation, to.rotation));
    return { ...movedObject(state, obj, position.x, position.y), rotation };
  });
  // The flip as one animation spec, as a rotation hands over its turn: `members` still holds where each stood.
  if (res.moved > 0 && onFlip) {
    onFlip({
      pivot: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, sweepDeg: 0, flip: { x: flip.mirror !== half, y: half },
      members: members.map((obj) => {
        const r = objectRect(obj);
        return { id: obj.id, from: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, spun: false };
      }),
    });
  }
  return res;
}

export interface DeleteGroupResult {
  /** Members removed. */
  deleted: number;
  /** Members left in place because their removal was refused (locked). */
  kept: number;
  /** Set only when nothing was removed (every member refused), and named by the first member.
   *  `reportDeleteGroup` keys the error-vs-info register off it. */
  refusal: Refusal | null;
}

/**
 * Delete every unlocked member of `ids`, and everything standing on a table among them, as one stroke
 * group and one undo entry, skipping stale ids.
 * Partial, unlike `applyGroupTransform`: survivors stay where they were. `onWillRemove` fires right
 * before a member's remove executes (the caller supplies the poof), gated on `removeObject`'s own
 * probe. One silent transaction, so skipped locks raise no toast each and a throw restores every
 * member; the caller reports `kept`.
 */
export function deleteGroup(
  executor: CommandExecutor, state: GridState, ids: readonly string[],
  onWillRemove?: (obj: PlacedObject) => void,
): DeleteGroupResult {
  const members = carriedMembers(state, ids);
  if (members.length === 0) return { deleted: 0, kept: 0, refusal: null };
  // A throw part-way takes the removals already applied back with it.
  const deleted = executor.transaction({ silent: true }, (tx) => {
    const n = members.reduce((count, obj) => {
      // Before the command, while the object still stands: the probe judges its removal, and the
      // hook animates the body the view still draws.
      if (executor.getRegistry().validatePreCommand(removeObjectCommand(obj), state).length === 0) {
        onWillRemove?.(obj);
      }
      return count + (removeObject(executor, obj).ok ? 1 : 0);
    }, 0);
    if (n > 0) tx.collapse();
    return n;
  });
  if (deleted > 0) return { deleted, kept: members.length - deleted, refusal: null };
  // Nothing removed. State is unchanged, so replaying the first member's own validation here
  // reproduces the error that refused it.
  const cmd = removeObjectCommand(members[0]!);
  const errors = executor.getRegistry().validatePreCommand(cmd, state);
  return { deleted: 0, kept: members.length, refusal: { cmd, errors } };
}

/** What a group drag previews: whether `moveGroup` would be accepted, the members it carries (what
 *  stands on a carried table included) and each as it would land (a bridge or ramp snapped onto its
 *  span, as `planObjectMove` resolves a single move). */
interface GroupMovePlan {
  valid: boolean;
  members: PlacedObject[];
  landed: PlacedObject[];
}

/** Plans `moveGroup` without running it, what the drag ghost draws and tints itself by. Validates
 *  every member's destination with the whole group lifted, and refuses a locked member because its
 *  removal would refuse; a member whose removal is refused lands unresolved, as in
 *  `planObjectPlacement`. Every member reads the one lifted view, which the probe cache keeps for the
 *  whole drag, so a move costs one rule pass per member and never rebuilds the map's indexes.
 *  Non-mutating. */
export function planGroupMove(
  executor: CommandExecutor, state: GridState, ids: readonly string[], dx: number, dy: number,
): GroupMovePlan {
  const members = carriedMembers(state, ids);
  const rules = executor.getRegistry();
  const probe = probeWithout(state, members);
  const cmds = members.map((obj) => placeObjectCommand(shiftedObject(state, obj, dx, dy)));
  // What stands on a carried table is judged with the carried bodies under it already landed.
  const riders = ridersAmong(cmds.map((cmd) => cmd.object));
  const tops = riders.size > 0 ? probeWith(probe, cmds.filter((cmd) => !riders.has(cmd.object.id)).map((cmd) => cmd.object)) : probe;
  const judgedIn = (id: string) => (riders.has(id) ? tops : probe);
  const landed = members.map((obj, i) => {
    const cmd = cmds[i]!;
    const removal = rules.validatePreCommand(removeObjectCommand(obj), state);
    return removal.length > 0 ? cmd.object : rules.resolve(cmd, judgedIn(obj.id).view).object;
  });
  const valid = members.length > 0 && !members.some((obj) => obj.locked)
    && cmds.every((cmd) => rules.validatePreCommand(cmd, judgedIn(cmd.object.id).view, judgedIn(cmd.object.id).scope).length === 0);
  return { valid, members, landed };
}
