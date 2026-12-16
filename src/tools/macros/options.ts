/** The options each macro runs with, and a macro paired with its own options as one request. */
import type { MacroCoord } from '../../core/model/types';
import { type AutoEdgeCut } from '../../state/editing/vocabulary';
import type { RaiseSteepness } from './terrain/raise';
import type { CurveAnchor } from '../../core/base/spline';
import type { MacroId } from './registry';

/** What every macro's options carry. */
interface CommonOpts {
  seed: number;
  /** Target cell: the aim point of an aimed macro, the destination for road and river drags. */
  at?: MacroCoord;
  /** Editable region, including terrain support and road crossings. */
  region?: MacroCoord[];
  /** Corner treatment from the active Auto Trim setting. */
  trim?: AutoEdgeCut;
}

/** A press that grows under a hold: a raise or a planting. */
interface HeldOpts extends CommonOpts {
  radius?: number;
  /** How many bursts of one held press have landed at this spot. For a planting that is the
   *  stand's age (`succession.ts`); for a raise it is the rung of the ladder (`raise.ts:ladderPeak`).
   *  1, or absent, is a short press. */
  stage?: number;
  /** The seed of the first burst of the hold this press belongs to. What belongs to the hold rather
   *  than to the burst (a planting's composition, a raise's outline) is drawn from it rather than
   *  from `seed`, so one hold lays one of them however many bursts it fires. Absent on a short press,
   *  where the press's own seed is the hold's. */
  anchorSeed?: number;
}

interface RaiseOpts extends HeldOpts {
  /** Which step kind to terrace with. The bar's own setting; `'wide'` when absent, since a press
   *  whose steepness nobody chose should be the one a person can walk up. */
  steepness?: RaiseSteepness;
  /** The level the hold measured at its anchor (`raise.ts:raiseFooting`), which every burst of that
   *  hold builds from. A hold must pass it and a tap need not: by the second burst the ground under
   *  the disc is the mound itself, and a footing re-read then climbs with the mass. It resets on
   *  re-anchor, alongside `heldCells`. */
  footing?: number;
  /** The flat indices every earlier burst of this hold raised: a later burst grows only these and
   *  bare ground, never a hand-built mountain or an earlier knuckle of the same drag. A plain array
   *  (never a `Set`): this crosses the worker boundary as job data. It resets on re-anchor. */
  heldCells?: readonly number[];
}

interface PlantingOpts extends HeldOpts {
  /** The ids every earlier burst of this hold planted and left standing: a later burst ages only
   *  these (see `succession.ts`), never a hand-placed plant or another press's stand. A plain array
   *  (never a `Set`): this crosses the worker boundary as job data. Absent on a short press, which
   *  ages nothing regardless. */
  heldIds?: readonly string[];
}

/** A drag from a source to a target. A river or road link without `from` builds nothing, and a run
 *  given `from` replays atomically. */
interface CourseOpts extends CommonOpts {
  from?: MacroCoord;
  /** Channel or road width in cells; 1 when absent. */
  width?: number;
}

interface StreamOpts extends CourseOpts {
  /** Adjustable river guide, in terrain cells. */
  anchors?: CurveAnchor[];
}

interface RoadLinkOpts extends CourseOpts {
  /** The catalog id of the surface to lay. */
  material?: string;
  /** Which drafted offer to lay, clamped into range. 0 when absent. */
  offer?: number;
}

interface RoadsOpts extends CommonOpts {
  /** The catalog id of the surface to lay. */
  material?: string;
  /** Road width in cells; 1 when absent. */
  width?: number;
  /** The ids an earlier press of this gesture laid, which this one may take back before laying its
   *  own (see `roads.ts:RoadNetworkInput.replace`). A plain array, never a `Set`: this crosses the
   *  worker boundary as job data. Absent is a first press, which takes nothing back. */
  replace?: readonly string[];
}

/** Each macro's options. */
export interface MacroOptsById {
  raise: RaiseOpts;
  stream: StreamOpts;
  'road-link': RoadLinkOpts;
  roads: RoadsOpts;
  'patch-tree': PlantingOpts;
  'patch-flora': PlantingOpts;
}

/** The options of macro `K`; of any macro when `K` is left open. */
export type MacroOpts<K extends MacroId = MacroId> = MacroOptsById[K];

/** One macro and its options, as one value a switch on `id` narrows. */
export type MacroRequest = { [K in MacroId]: { id: K; opts: MacroOptsById[K] } }[MacroId];

/** The request for `id` and `opts`. TypeScript cannot correlate a generic id with its options, so
 *  this is the one place the pair is asserted to belong together. */
export function requestOf<K extends MacroId>(id: K, opts: MacroOpts<K>): MacroRequest {
  return { id, opts } as MacroRequest;
}
