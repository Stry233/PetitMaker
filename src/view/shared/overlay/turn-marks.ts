/**
 * The selection's marks through a turn. An object's spin and a group's turn set these on every
 * frame of their animation, at the progress the objects are drawn at, so marks and objects ride one
 * clock (`view/shared/motion/group-arc.ts`).
 */
import type { GridState } from '../../../core/model/types';
import { selectionMarks, turningMarks, type SelectionMarks } from '../../../state/selection/selection-marks';
import { arcMotion, arcOffset } from '../motion/group-arc';
import type { GroupRotation } from '../../../tools/pointer/runtime';

/** The marks at `eased` of the way through a turn whose members stand `dx`, `dy` cells short of
 *  their places; once it lands, the members' own marks as selected objects. */
function marksThroughTurn(gs: GridState, members: readonly { id: string; dx: number; dy: number }[], eased: number, showNumbers: boolean): SelectionMarks {
  if (eased >= 1) return selectionMarks(gs, members.map((m) => ({ kind: 'object', id: m.id }) as const), { showNumbers });
  return turningMarks(gs, members, showNumbers);
}

/** One object spinning in place: its footprint is the turned one throughout, and nothing travels. */
export function spinMarks(gs: GridState, id: string, eased: number, showNumbers: boolean): SelectionMarks {
  return marksThroughTurn(gs, [{ id, dx: 0, dy: 0 }], eased, showNumbers);
}

/** A group turning about its pivot: each member's mark travels the arc its object does. */
export function groupTurnMarks(gs: GridState, turn: GroupRotation, eased: number, showNumbers: boolean): SelectionMarks {
  const sweepRad = (turn.sweepDeg * Math.PI) / 180;
  const members = turn.members.map((m) => {
    const { dx, dy } = arcOffset(arcMotion(turn.pivot, m.from), sweepRad, eased);
    return { id: m.id, dx, dy };
  });
  return marksThroughTurn(gs, members, eased, showNumbers);
}
