/** What a sandbox world holds beside its map: the store's session fields, a press in progress and the drag it runs, the notices and feedback its verbs give, and the clock a held press ticks on. */
import type { GridState, MacroCoord } from '../../core/model/types';
import type { BlockRef } from '../../state/selection/selection';
import type { RegionOwner, Regions } from '../../state/editing/region';
import type { TextKey } from '../../i18n/keys';
import type { HoldClock } from '../../tools/pointer/macros';
import { DEFAULT_REGION_REQUEST, type RegionRequest, type RegionTool } from '../../state/editing/vocabulary';
import type { GroupRotation } from '../../tools/objects';
import { REST_STEP, type BlueprintStep } from '../../state/slices/blueprint';
import type { PressPlan } from '../../view/interaction/press/press-plan';

/** A drag the sandbox runs through the map's own drag session (`SandboxWorld.drag`). */
export interface WorldDrag {
  begin(anchorId: string, at: MacroCoord, copy?: boolean): boolean;
  /** Begins a move, or with `copy` a copy, of the placed blueprint the selection is, pressed at `at`
   *  inside its frame. */
  beginPlacement(at: MacroCoord, copy: boolean): boolean;
  preview(at: MacroCoord): void;
  commit(at: MacroCoord): void;
}

/** A clock that runs only when told: each repeat fires once per period passed, in time order. */
export class StepClock implements HoldClock {
  private now = 0;
  private readonly repeats = new Set<{ due: number; ms: number; tick: () => void }>();

  every(ms: number, tick: () => void): () => void {
    const repeat = { due: this.now + ms, ms, tick };
    this.repeats.add(repeat);
    return () => { this.repeats.delete(repeat); };
  }

  advance(ms: number): void {
    const end = this.now + Math.max(0, ms);
    for (;;) {
      let next: { due: number; ms: number; tick: () => void } | null = null;
      for (const r of this.repeats) if (r.due <= end && (!next || r.due < next.due)) next = r;
      if (!next) break;
      this.now = next.due;
      next.due += next.ms;
      next.tick();
    }
    this.now = end;
  }

}

/** The store's selection, region and step fields a world holds, as the store's field functions read them. */
export interface WorldSession {
  readonly selection: BlockRef[];
  readonly pickedCell: MacroCoord | null;
  readonly multiSelectLatched: boolean;
  readonly moveLatched: boolean;
  readonly gridState: GridState | null;
  readonly layerVisibility: Record<number, boolean>;
  readonly selectingRegion: boolean;
  readonly regionSelectionOwner: RegionOwner | null;
  readonly regions: Regions;
  readonly regionUndoLane: MacroCoord[][];
  readonly regionRedoLane: MacroCoord[][];
  readonly regionTool: RegionTool;
  readonly regionBrushShape?: Exclude<RegionTool, 'erase'>;
  readonly regionRequest: RegionRequest;
  readonly blueprintStep: BlueprintStep;
}

/** A session as a fresh editor holds it, on no map yet. */
export const EMPTY_SESSION: WorldSession = {
  selection: [], pickedCell: null, multiSelectLatched: false, moveLatched: false,
  gridState: null, layerVisibility: {}, selectingRegion: false, regionSelectionOwner: null, regions: {},
  regionUndoLane: [], regionRedoLane: [], regionTool: 'free', regionRequest: DEFAULT_REGION_REQUEST, blueprintStep: REST_STEP,
};

/** A notice a selection verb said, by key, in the live toast's tone. */
export interface SandboxNotice {
  key: TextKey;
  params?: Record<string, string | number>;
  tone: 'info' | 'warning';
}

/** The object layer's feedback a world's verbs play: a Help figure's view supplies it. */
export interface SandboxFeedback {
  plop(id: string): void;
  poof(id: string): void;
  spin(id: string, fromDeg: number, toDeg: number): void;
  groupSpin(turn: GroupRotation): void;
}

/** One press of the map in progress: its plan and what its arms have started. */
export interface MapPress {
  at: MacroCoord;
  touch: boolean;
  plan: PressPlan;
  /** The press has travelled, so its drag arms ran. */
  dragged: boolean;
  /** A waiting press's hold ran out, so its hold arms ran and its release is spent. */
  held: boolean;
  /** The band's first cell, while the press draws one. */
  band: MacroCoord | null;
  drag: WorldDrag | null;
  /** The press is a stroke of the tool. */
  tool: boolean;
  /** The press carries the armed item's preview, dropping it on release. */
  previewing: boolean;
}

/** One step of a press an intent runs for: the press, the point the step is at, and whether the
 *  step is the press's tap. */
export interface PressStep { press: MapPress; at: MacroCoord; tap: boolean }
