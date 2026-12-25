/**
 * The landmark repair of a map just opened: from the moment a load's compatibility report holds
 * objects to move until the visitor has chosen how they move and, for a hand repair, finished it.
 *
 * Self-contained: no setter here reads another slice.
 */
import type { StateCreator } from 'zustand';
import type { GridState } from '../../core/model/types';
import type { CompatibilityReport, RelocationResult } from '../session/compatibility';
import type { ParkedEditor } from './planet-session';

/** The map a load brought as it came, before any repair, for Export first: the file opened, as read
 *  and under the name it came with (`file`), or the map as decoded or carried (`map`), written out as
 *  a save file. */
export type LoadedOriginal =
  | { kind: 'file'; file: Blob; name: string; format: 'json' | 'image' }
  | { kind: 'map'; state: GridState };

/** A plan still being made off the page's thread: `stop` ends the making with the plan unmade,
 *  `ended` settles, never rejecting, once the plan is made or the making stopped, and `share` reads
 *  how far the making stands, 0 to 1, never falling. */
export interface PlanMaking { stop: () => void; ended: Promise<void>; share: () => number }

/** A plan landing on the open map a slice at a time: the map takes no other edit until it ends
 *  (`display/scene-view.ts:mapLookOnly`). `finish` lands what is left at once, `landed` settles
 *  with what the landing did, and `share` reads how far it stands, 0 to 1, never falling. `planned`
 *  is present while the plan is still being made off the page's thread, where `finish` would make
 *  it on the page's; it settles once the making ended. */
export interface PlanLandingUnderWay {
  finish: () => RelocationResult;
  landed: Promise<RelocationResult | null>;
  share: () => number;
  planned?: Promise<void>;
}

export type RepairSession =
  | {
    /** The choice is asked over the map that was open, which nothing has touched; the decoded map
     *  waits in `pending`. */
    phase: 'choose';
    /** What the load found, with the planner's proposals. */
    report: CompatibilityReport;
    /** The decoded map, off the store; the choice's pictures read it. */
    pending: GridState;
    /** Opens `pending` as the live map, with what the load carries beside it (history, camera, notes). */
    install: () => void;
    /** The map as the load brought it, unrepaired; never the open map. */
    original: LoadedOriginal;
    /** Present while the report's plan is still being made: the choice's pictures and the automatic
     *  repair's count wait for it, and reading `report.plan` meanwhile finishes it on the page's thread. */
    planning?: PlanMaking;
    /** Present once the automatic repair was chosen and `pending` is open with its plan still
     *  landing: nothing is left to choose or cancel. */
    landing?: PlanLandingUnderWay;
  }
  | {
    /** The decoded map is open with the objects where the save had them, and the visitor moves or
     *  deletes each. */
    phase: 'hand';
    report: CompatibilityReport;
    /** The editor Cancel brings back: the map that was open before this one, as it was. */
    cancelTo: ParkedEditor | null;
    /** The report's objects that still stand against the rules, in report order. */
    left: readonly string[];
    /** Present from Repair the rest until its plan has landed: `landed` settles with what landing it
     *  did, or null where the repair ended first. */
    resting?: { stop: () => void; landed: Promise<RelocationResult | null> };
    /** Present while that plan is landing. */
    landing?: PlanLandingUnderWay;
  };

/** The modes a hand repair offers: none, so only selection, moving and deleting act. */
export const REPAIR_BUILD_MODES = [] as const;

/** What the automatic repair does to the report's objects: how many it moves, and how many find no
 *  place and are removed. Reads the report's plan, so a caller asks it once the plan is made. */
export function automaticRepairCounts(report: CompatibilityReport): { moved: number; removed: number } {
  const moved = report.plan.moves.filter((m) => m.proposal.kind !== 'no-place').length;
  return { moved, removed: report.plan.moves.length - moved };
}

export interface RepairSessionSlice {
  /** Null when no repair is under way. */
  repairSession: RepairSession | null;
  setRepairSession: (session: RepairSession | null) => void;
}

export const createRepairSessionSlice: StateCreator<RepairSessionSlice, [], [], RepairSessionSlice> = (set) => ({
  repairSession: null,
  setRepairSession: (repairSession) => set({ repairSession }),
});
