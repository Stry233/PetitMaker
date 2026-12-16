/*
 * A body of objects carried as one: lifted off the map together and laid again where a move, a turn
 * or a flip puts each, as one stroke group and one undo entry, all or nothing. A table carries what
 * stands on its top this way (`state/objects/table-top.ts:withRiders`), whether it is moved alone or with a
 * selection.
 */
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';
import type { Command, GridState, PlacedObject, Refusal, ValidationError } from '../../core/model/types';
import type { CommandExecutor, Stroke } from '../../core/commands/command-executor';
import { stripCoatingsFor } from '../placement/coatings';

export interface GroupOpResult {
  /** Members re-placed. Zero on a refusal: a geometric group operation is all-or-nothing. */
  moved: number;
  /** The object that refused the operation, when one can be named. */
  blockedBy: string | null;
  /** The refused command and its errors, for callers that surface `validation-failed`. */
  refusal: Refusal | null;
}

export const NOTHING: GroupOpResult = { moved: 0, blockedBy: null, refusal: null };

function refuse(
  tx: Stroke, blockedBy: string | null, cmd: Command, errors: ValidationError[],
): GroupOpResult {
  tx.rollback();
  return { moved: 0, blockedBy, refusal: { cmd, errors } };
}

/**
 * Visual hook invoked once per member right before its own place command executes — the moment its
 * new geometry is about to appear. By then every member's old wrapper is already gone
 * (`applyGroupTransform` removes the whole group before placing any of it, so there is no
 * "old wrapper still exists" moment to animate a departure from, unlike a single delete's poof).
 * Lets a caller request a landing animation on the view it owns; never invoked for a member the
 * transform never reaches (an earlier refusal rewinds before placing anything).
 */
export type GroupPlaceHook = (member: PlacedObject, next: PlacedObject) => void;

/**
 * Lift every member off the map, then place each where `destination` puts it, as one stroke group
 * and one undo entry. Every removal lands before any placement, or a destination inside the group's
 * own footprint collides. Every removal's result is checked, since V-LOCK-02 refuses a locked
 * removal while nothing gates the placement after it. Any refusal rewinds to the start; move and
 * rotate share this contract, `deleteGroup` applies partially.
 */
export function applyGroupTransform(
  executor: CommandExecutor, state: GridState, members: readonly PlacedObject[],
  destination: (obj: PlacedObject) => PlacedObject,
  onWillPlace?: GroupPlaceHook,
): GroupOpResult {
  if (members.length === 0) return NOTHING;
  // Silent: the executor's own toast would name an intermediate command the user never issued.
  // Refusals reach the caller through the result instead.
  return executor.transaction({ silent: true }, (tx): GroupOpResult => {
    for (const obj of members) {
      const cmd = removeObjectCommand(obj);
      const res = executor.execute(cmd);
      if (!res.success) return refuse(tx, obj.id, cmd, res.errors);
    }
    let last: Command = removeObjectCommand(members[0]!);
    for (const obj of members) {
      const next = destination(obj);
      onWillPlace?.(obj, next);
      // Coat over any road the destination covers, as a single placement does. After the removal
      // loop above, so a member's own cells are already free and a road it was sitting on is not
      // mistaken for one to strip.
      stripCoatingsFor(executor, state, next);
      const cmd = placeObjectCommand(next);
      last = cmd;
      const res = executor.execute(cmd);
      if (!res.success) return refuse(tx, obj.id, cmd, res.errors);
    }
    const violations = tx.commit();
    if (violations.length > 0) {
      // A post-stroke violation reverts only as far as a clean state, which would leave the rest of
      // the group as a partial arrangement. No member is named: the violation is about the map.
      return refuse(tx, null, last, violations);
    }
    return { moved: members.length, blockedBy: null, refusal: null };
  });
}
