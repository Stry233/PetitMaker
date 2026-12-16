/** What a macro run says of itself: its report, the refusals it can name with each one's toast key, and its outcome. */
import type { MacroCoord } from '../../core/model/types';
import type { I18nKey } from '../../i18n/keys';

/**
 * What a macro has to say beyond what it built. Never localized here: a macro that spoke to the
 * user could only ever have one caller. `code` is what the shell narrates from, `reason` is what
 * the agent reads, and they are two audiences rather than two truths.
 */
export interface MacroReport {
  ends?: [MacroCoord, MacroCoord];
  reason?: string;
  code?: MacroRefusal;
  /** Where the report stands, when it is about one place: the door a spur could not reach. A toast
   *  that says "somewhere on this map" about a specific doorway is not a report. */
  at?: MacroCoord;
  /** Cells the run needed and a hand-placed decoration holds. Nothing here is removed: the ghost marks
   *  them, and the refusal is the whole of what the run does about them. */
  blocked?: MacroCoord[];
  /** How many cells a wide road's corridor lost to a standing planting it went around rather than
   *  removed. Present only above width 1, where it is the normal outcome rather than a corner: the
   *  road necks, and the caller is the only one that can say so. */
  narrowedByPlanting?: number;
  /** The profiles this run drafted between the endpoints, in offer order. The tool names them. */
  offers?: readonly string[];
  /** roads: everything this gesture's work now amounts to, for the caller to hand to the next
   *  press. Absent means the run had nothing to say about ownership, never "it owns nothing". */
  ownedIds?: readonly string[];
  /** The tier the ground under an aimed raise could carry, which is at or below the rung asked for.
   *  A hold reads it to know the ladder has topped out. */
  peak?: number;
}

export type MacroRefusal =
  | 'terrain-blocked'
  | 'river-blocked'
  | 'nothing-to-connect'    // no building or structure on open ground
  | 'no-route'              // ends found, no ground between them
  | 'already-connected'     // every building here already meets the network: this is the plan
  | 'unjoined'              // the pavement could not be made one piece, so none was kept
  | 'door-unreachable'      // this doorway has no way through
  | 'unrouted'              // doorsteps found, but no open ground routes between them
  | 'stranded'              // a network was laid, and this building stands where it cannot reach
  | 'blocked';              // a planting holds a cell the route needed, and it was left standing

/** The one toast key for each refusal a macro can report, so every tool that narrates a refusal
 *  agrees about what a code means. Never localized here (see `MacroReport`'s own header): the caller narrates. */
export const EMPTY_KEY: Record<MacroRefusal, I18nKey> = {
  'terrain-blocked': 'smart.terrain_blocked',
  'river-blocked': 'smart.river_blocked',
  'already-connected': 'smart.roads_settled',
  'no-route': 'smart.empty_link',
  unjoined: 'smart.unjoined',
  'door-unreachable': 'smart.no_door',
  unrouted: 'smart.unrouted',
  stranded: 'smart.stranded',
  blocked: 'smart.blocked',
  'nothing-to-connect': 'smart.empty_roads',
};

/** A run's result: its report, and what it changed. */
export interface MacroOutcome extends MacroReport {
  /** Cells plus objects the macro actually changed, measured off the map after the commit. Zero is
   *  a result, not a failure. */
  changes: number;
}
