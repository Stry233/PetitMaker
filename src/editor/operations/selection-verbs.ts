/**
 * What the selection's Rotate, Delete and Copy act on, for the live editor and a sandbox world alike:
 * a placed blueprint selected whole, several objects as one body, or one object. Each takes the
 * world's executor, map and selection and the hooks through which its caller plays and says the
 * result, so neither caller holds a dispatch of its own.
 */
import type { CommandExecutor } from '../../core/commands/command-executor';
import type { PlacedGroup } from '../../core/model/placed-group';
import { turnRotation, type GridState, type PlacedObject, type Refusal } from '../../core/model/types';
import { getCatalogItem } from '../../state/catalog/catalog';
import { selectedObjectIds, singleSelection, type BlockRef } from '../../state/selection/selection';
import { copyGroup } from '../../tools/blueprint';
import {
  copyArrangement, deleteGroup, rotateGroup, rotateObject,
  type CopyResult, type DeleteGroupResult, type GroupRotation, type QuarterTurn,
} from '../../tools/objects';

/** The cause a group rotation's and a flip's map changes carry, so a surface placed around the
 *  selection can hold still while the members turn under it. */
export const GROUP_ROTATION_CAUSE = 'group-rotation';

/** The world a selection verb acts in. */
export interface SelectionWorld {
  executor: CommandExecutor;
  state: GridState;
  selection: readonly BlockRef[];
  /** The placed blueprint the selection is, whole, in Blueprint mode; null otherwise. */
  group: PlacedGroup | null;
  /** Says a refusal; null says nothing. */
  report(refusal: Refusal | null): void;
}

interface TurnHooks {
  /** Lays the selected placed blueprint again turned whole, its terrain with its objects. */
  turnGroup(group: PlacedGroup, turn: QuarterTurn): void;
  /** Plays the turn several objects made as one body. */
  groupTurn(turn: GroupRotation): void;
  /** Plays one object's spin, in degrees. */
  spin(id: string, fromDeg: number, toDeg: number): void;
  /** Turns `obj` where it is the planet session's landmark, which turns about its centre; whether
   *  it was. Absent where no planet session holds the map. */
  sessionLandmark?(obj: PlacedObject, turn: QuarterTurn): boolean;
}

/** Turns the selection a quarter either way: a placed blueprint whole, several objects as one rigid
 *  body, the planet session's landmark about its centre, a rotatable object in place. */
export function turnSelection(world: SelectionWorld, delta: 90 | -90, hooks: TurnHooks): void {
  const { executor, state, selection } = world;
  const turn: QuarterTurn = delta === 90 ? 1 : -1;
  if (world.group) { hooks.turnGroup(world.group, turn); return; }
  if (selection.length > 1) {
    const ids = selectedObjectIds(selection);
    if (ids.length < 2) return;
    world.report(executor.withCause(GROUP_ROTATION_CAUSE, () => rotateGroup(executor, state, ids, turn, hooks.groupTurn)).refusal);
    return;
  }
  const one = singleSelection(selection);
  const cur = one?.kind === 'object' ? state.objects.get(one.id) : undefined;
  if (!cur) return;
  if (hooks.sessionLandmark?.(cur, turn)) return;
  if (!getCatalogItem(cur.catalogId)?.rotatable) return;
  const result = rotateObject(executor, state, cur, turnRotation(cur.rotation, turn), { from: cur.rotation, to: cur.rotation + delta });
  if (result.ok) hooks.spin(cur.id, result.spin!.from, result.spin!.to);
  else world.report(result.refusal);
}

interface DeleteHooks {
  /** Takes the selected placed blueprint back whole and puts the selection down. */
  takeBack(group: PlacedGroup): void;
  /** Plays the removal of `obj`, before it goes. */
  poof(obj: PlacedObject): void;
  /** Selects what survived, as no step of its own. */
  keep(refs: BlockRef[]): void;
}

/** Deletes `ids` of the selection, locked members kept: a placed blueprint selected whole is taken
 *  back whole, and the selection keeps whoever survived. The refusal is reported; the counts are
 *  the caller's to say. */
export function deleteInSelection(world: SelectionWorld, ids: readonly string[], hooks: DeleteHooks): DeleteGroupResult {
  if (world.group) {
    hooks.takeBack(world.group);
    return { deleted: ids.length, kept: 0, refusal: null };
  }
  const result = deleteGroup(world.executor, world.state, ids, hooks.poof);
  hooks.keep(ids.filter((id) => world.state.objects.has(id)).map((id) => ({ kind: 'object', id }) as const));
  world.report(result.refusal);
  return result;
}

/** What Copy takes of the selection: a placed blueprint selected whole with its terrain, else the
 *  selected objects. */
export function copyOfSelection(state: GridState, selection: readonly BlockRef[], group: PlacedGroup | null): Pick<CopyResult, 'arrangement' | 'leftOut'> {
  return group ? { arrangement: copyGroup(state, group), leftOut: 0 } : copyArrangement(state, selectedObjectIds(selection));
}
