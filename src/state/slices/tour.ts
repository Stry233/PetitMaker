/**
 * The welcome tour's run: whether it runs, where it stands on its deck (`TourPhase`) and what a
 * Show me borrowed from the interface (`TourBorrow`), with the one transition every move goes
 * through. The cross-slice calls are all the tour's: `poseTour` applies what a Show me step shows
 * through the edit, prefs, shell and Blueprint slices' own setters, every move of a run gives back
 * what a Show me borrowed through those setters and the map's executor, and a start reads the
 * planet session (`tourOpenable`) and records the offer (`onboarding/tour-offer.ts`).
 */
import type { StateCreator } from 'zustand';
import type { BlockRef } from '../selection/selection';
import type { CommandExecutor, HistoryMark } from '../../core/commands/command-executor';
import type { GridState, MacroCoord } from '../../core/model/types';
import { recordTourOffered } from '../onboarding/tour-offer';
import { showMeStands } from '../onboarding/tour-gates';
import { cancelEditsInFlight, editsInFlight } from '../session/edits-in-flight';
import type { BuildMode } from '../editing/edit-mode';
import type { ContentView } from '../map/content-view';
import type { Regions } from '../editing/region';
import { DEFAULT_REGION_REQUEST, type RegionRequest } from '../editing/vocabulary';
import { mapHeld } from '../session/frame-pose';
import { editModeFields, type EditSlice } from './edit';
import type { AnnotationsSlice } from './annotations';
import { REST_STEP, type BlueprintSlice, type BlueprintStep, type BlueprintUi } from './blueprint';
import type { PlanetSessionSlice } from './planet-session';
import type { RepairSessionSlice } from './repair-session';
import type { PrefsSlice, ViewMode } from './prefs';
import type { ShareSection, ShellSlice } from './shell';

/** What a tour's Show me step asks the interface to show; an absent field is left as it stands. */
export interface TourPose {
  mode?: BuildMode | null;
  view?: ViewMode;
  /** The save-and-share window open at a section, or closed. */
  share?: ShareSection | null;
  /** Blueprint's strip standing: a save step backs out to its frame step and a frame step to where it
   *  was started, as Cancel does, and an open explorer folds. */
  blueprint?: 'strip';
}

/** The selection the engine slice holds, as the tour reads and restores it, and the picked block an arming drops (this slice names no engine module). */
type SelectionHeld = { selection: BlockRef[]; pickedCell: MacroCoord | null };
/** Blueprint's page state with the armed blueprint Blueprint mode resumes and the step it stands at,
 *  which an arming given back reads (`editModeFields`), and the ways back from its steps a Show me's
 *  pose takes. */
type BlueprintHeld = { blueprint: BlueprintUi; blueprintStep: BlueprintStep }
  & Pick<BlueprintSlice, 'backToBlueprintFrame' | 'leaveBlueprintFrame' | 'foldBlueprintExplorer'>;
/** The live map and its executor the engine slice holds, as the tour marks and returns its history. */
type HistoryHeld = { gridState: GridState | null; commandExecutor: Pick<CommandExecutor, 'markHistory' | 'returnTo'> | null };
type EditingHeld = EditSlice & SelectionHeld & Pick<BlueprintHeld, 'blueprint' | 'blueprintStep'>;

/** The editing state a Show me's pose or the visitor's tries can move, kept exactly. What is armed
 *  and the material it lays, the placement's turn and Blueprint's page state (the armed blueprint,
 *  its turn and the library's view) hold on any map; the fields of
 *  `MAP_EDITING_RESET` belong to the map they were made on. Tool sizes and shapes are the visitor's
 *  and stay. */
const MAP_FREE_FIELDS = [
  'editMode', 'tileMaterial', 'tileMaterialPicked', 'roadFamilyMaterials', 'placementRotation', 'blueprint',
] as const satisfies readonly (keyof EditingHeld)[];

/** The editing fields that belong to the map they were made on, as a map just opened holds them:
 *  the selection with its picked block and touch latches, the painted region with its painting, its
 *  request and undo lanes and Blueprint's step, whose frame step is that painting, the layer built on and the
 *  layers and content shown. The editing part of `shell.ts:mapSessionReset`. */
export const MAP_EDITING_RESET = {
  selection: [] as BlockRef[], pickedCell: null, multiSelectLatched: false, moveLatched: false,
  selectingRegion: false, regionSelectionOwner: null, regionRequest: DEFAULT_REGION_REQUEST as RegionRequest, regions: {} as Regions, blueprintStep: REST_STEP,
  regionUndoLane: [] as MacroCoord[][], regionRedoLane: [] as MacroCoord[][],
  displayLayer: null, layerVisibility: {} as Record<number, boolean>, contentView: 'all' as ContentView,
} as const satisfies Partial<EditingHeld>;
const MAP_FIELDS = Object.keys(MAP_EDITING_RESET) as (keyof typeof MAP_EDITING_RESET)[];
type TourEditing = Pick<EditingHeld, (typeof MAP_FREE_FIELDS)[number] | (typeof MAP_FIELDS)[number]>;

/** What a Show me found before its first pose, given back exactly as it ends: `history` is the map
 *  with its undo and redo, `locks` its layer locks and `notes` whether its notes layer is shown and
 *  locked, so what the visitor built, locked or hid while trying comes off again; `map` is the map
 *  they belong to. */
interface TourBorrow {
  editing: TourEditing; view: ViewMode; assistant: boolean; share: boolean; shareTarget: ShareSection | null;
  map: GridState | null; history: HistoryMark | null; locks: ReadonlySet<number> | null;
  notes: NotesShown;
}

/** Whether a map's notes layer is shown and locked, as its row reads them: a map with no notes yet
 *  has its layer shown and open. */
interface NotesShown { visible: boolean; locked: boolean }
const notesShownOf = (map: GridState | null): NotesShown =>
  ({ visible: map?.annotations?.visible !== false, locked: map?.annotations?.locked === true });

/** Where a tour run stands: on a card, in a card's Show me at a step, or on the recap. */
export type TourPhase =
  | { kind: 'deck'; card: number }
  | { kind: 'show'; card: number; step: number }
  | { kind: 'recap' };

/** Where every run starts, and where the phase rests while none runs. */
export const FIRST_TOUR_PHASE: TourPhase = { kind: 'deck', card: 0 };

/** The deck a run moves over, as the store reads it: how many Show me steps each card holds, in order. */
export type TourDeckShape = readonly number[];

/** A move of a running tour over its deck: to a card, the next card (the recap after the last), the
 *  card before, into the card's Show me, or on from Show me step `from` (back to its card after the
 *  last), so a step heard twice moves once. */
export type TourMove =
  | { kind: 'go'; card: number }
  | { kind: 'next' }
  | { kind: 'back' }
  | { kind: 'showMe' }
  | { kind: 'stepOn'; from: number };

/** Where `move` takes a run standing at `phase` over `deck`; null where it goes nowhere. */
function tourPhaseAfter(phase: TourPhase, move: TourMove, deck: TourDeckShape): TourPhase | null {
  switch (move.kind) {
    case 'go': return { kind: 'deck', card: Math.max(0, Math.min(deck.length - 1, move.card)) };
    case 'next':
      if (phase.kind !== 'deck') return null;
      return phase.card < deck.length - 1 ? { kind: 'deck', card: phase.card + 1 } : { kind: 'recap' };
    case 'back': return phase.kind === 'deck' && phase.card > 0 ? { kind: 'deck', card: phase.card - 1 } : null;
    case 'showMe': return phase.kind === 'deck' && (deck[phase.card] ?? 0) > 0 ? { kind: 'show', card: phase.card, step: 0 } : null;
    case 'stepOn':
      if (phase.kind !== 'show' || phase.step !== move.from) return null;
      return move.from + 1 < (deck[phase.card] ?? 0) ? { ...phase, step: move.from + 1 } : { kind: 'deck', card: phase.card };
  }
}

/** Whether the tour can start: not while a session holds the map and has set the interface it
 *  walks aside. Entry refuses on it and every door to the tour shows it. */
export function tourOpenable(s: Parameters<typeof mapHeld>[0]): boolean {
  return !mapHeld(s);
}

/** Whether a Show me can start: not while a note is being written, which its pose would ask to
 *  discard, nor while an edit is still landing (`landing`), which a history marked in the middle of
 *  it would keep half of. Entry refuses on it and the Show me button shows it. */
export function showMeOpenable(s: Pick<AnnotationsSlice, 'annotationDraft'>, landing = editsInFlight()): boolean {
  return s.annotationDraft === null && !landing;
}

export interface TourSlice {
  /** Whether the tour is running. Settings, Help and the startup check open it from outside a React tree. */
  tourRunning: boolean;
  /** Starts a run on its first card without recording an offer where one may start (`tourOpenable`),
   *  or ends the run as `finishTour` does. */
  setTourRunning: (running: boolean) => void;
  /** Where the run stands, `FIRST_TOUR_PHASE` while none runs. It moves only through `setTourPhase`,
   *  `moveTour`, `startTour`, `finishTour` and `leaveShowMe`, one transition that gives back what a
   *  Show me borrowed in the same update as the Show me ends, however it ends. */
  tourPhase: TourPhase;
  /** Moves the running tour to `phase`; nothing while none runs. */
  setTourPhase: (phase: TourPhase) => void;
  /** Makes `move` over `deck`, the cards the page offers; nothing while none runs or where it goes nowhere. */
  moveTour: (move: TourMove, deck: TourDeckShape) => void;
  /** What the running Show me borrowed from the interface; null while none is posed. */
  tourBorrow: TourBorrow | null;
  /** Runs tour `version` from its first card, over a run standing too, and records that version as
   *  offered; nothing where no tour may start (`tourOpenable`). */
  startTour: (version: number) => void;
  /** Ends a run, giving back anything a Show me still holds. */
  finishTour: () => void;
  /** Leaves a standing Show me for its card. */
  leaveShowMe: () => void;
  /** Shows what a Show me step asks for, borrowing the interface as the first step poses it; nothing
   *  while no Show me stands. No note is being written meanwhile (`showMeOpenable`), so a pose never asks to discard one. */
  poseTour: (pose: TourPose) => void;
}

/** Runs `body` with every store write it makes published as one update (`state/store.ts:batchStore`). */
type Batch = <T>(body: () => T) => T;
const unbatched: Batch = (body) => body();

type TourDeps = TourSlice & EditSlice & SelectionHeld & BlueprintHeld & HistoryHeld
  & Pick<PlanetSessionSlice, 'planetSession'> & Pick<RepairSessionSlice, 'repairSession'>
  & Pick<AnnotationsSlice, 'annotationDraft' | 'annotationSelection' | 'setAnnotationsVisible' | 'setAnnotationsLocked'>
  & Pick<PrefsSlice, 'setViewMode' | 'viewMode'>
  & Pick<ShellSlice, 'modals' | 'setModal' | 'openShare' | 'shareTarget' | 'assistantOpen'>;

/** `batch` is the store's own, which a run's give-back publishes through. */
export const createTourSlice = (batch: Batch = unbatched): StateCreator<TourDeps, [], [], TourSlice> => (set, get) => {
  /**
   * Moves the run to `phase` and gives back what a Show me borrowed, all published as one update.
   * The borrow comes off with the move first, so a listener hearing the give-back's own effects
   * finds no Show me left to give back. Then edits still landing are cancelled and the map returns to
   * its mark, so the selection given back names objects that stand again, and the view is put back
   * (its preference written now the borrow is off). On another map (one opened meanwhile) only what
   * holds on any map comes back.
   */
  const giveBack = (borrowed: TourBorrow, running: boolean, phase: TourPhase): void => batch(() => {
    set({ tourBorrow: null, tourRunning: running, tourPhase: phase });
    cancelEditsInFlight();
    const sameMap = get().gridState === borrowed.map;
    if (sameMap && borrowed.history) get().commandExecutor?.returnTo(borrowed.history);
    if (get().viewMode !== borrowed.view) get().setViewMode(borrowed.view);
    if (sameMap) {
      const notes = notesShownOf(get().gridState);
      if (notes.visible !== borrowed.notes.visible) get().setAnnotationsVisible(borrowed.notes.visible);
      if (notes.locked !== borrowed.notes.locked) get().setAnnotationsLocked(borrowed.notes.locked);
    }
    const st = get();
    const grid = st.gridState;
    const relock = sameMap && grid && borrowed.locks && grid.lockedLayers !== borrowed.locks ? grid : null;
    // A new Set, as `setLayerLocked` writes, so a selector over the locks sees the change.
    if (relock) relock.lockedLayers = new Set(borrowed.locks);
    const kept = Object.fromEntries((sameMap ? [...MAP_FREE_FIELDS, ...MAP_FIELDS] : MAP_FREE_FIELDS)
      .map((key) => [key, borrowed.editing[key]])) as Partial<TourEditing>;
    const material = { tileMaterial: borrowed.editing.tileMaterial, tileMaterialPicked: borrowed.editing.tileMaterialPicked };
    // `editModeFields` derives what the arming implies over the material given back with it, then
    // the borrowed fields override it exactly.
    set({
      ...editModeFields({ ...st, ...material }, borrowed.editing.editMode),
      ...kept,
      ...(relock ? { gridState: relock } : null),
      assistantOpen: borrowed.assistant,
      shareTarget: borrowed.shareTarget,
      ...(st.modals.share === borrowed.share ? null : { modals: { ...st.modals, share: borrowed.share } }),
    });
  });
  /** The one move of a run: to `phase`, running or not, in one update with what a Show me it leaves
   *  gives back. A Show me it would start that cannot start (`showMeOpenable`) is refused. */
  const moveRun = (running: boolean, phase: TourPhase): void => {
    const st = get();
    const was = st.tourPhase;
    const stays = running && phase.kind === 'show' && was.kind === 'show' && was.card === phase.card;
    if (phase.kind === 'show' && !stays && !showMeOpenable(st)) return;
    if (!stays && st.tourBorrow) giveBack(st.tourBorrow, running, phase);
    else set({ tourRunning: running, tourPhase: phase });
  };
  return {
    tourRunning: false,
    setTourRunning: (running) => {
      if (!running) get().finishTour();
      else if (!get().tourRunning && tourOpenable(get())) moveRun(true, FIRST_TOUR_PHASE);
    },
    tourPhase: FIRST_TOUR_PHASE,
    setTourPhase: (phase) => { if (get().tourRunning) moveRun(true, phase); },
    moveTour: (move, deck) => {
      const phase = tourPhaseAfter(get().tourPhase, move, deck);
      if (phase) get().setTourPhase(phase);
    },
    tourBorrow: null,
    startTour: (version) => {
      if (!tourOpenable(get())) return;
      recordTourOffered(version);
      moveRun(true, FIRST_TOUR_PHASE);
    },
    finishTour: () => moveRun(false, FIRST_TOUR_PHASE),
    leaveShowMe: () => {
      const { tourPhase: phase } = get();
      if (phase.kind === 'show') get().setTourPhase({ kind: 'deck', card: phase.card });
    },
    poseTour: (pose) => {
      if (!showMeStands(get())) return;
      // A save step's stand-in has no place in what a Show me gives back: it stands back to its frame
      // step first, which comes back whole.
      if (!get().tourBorrow) get().backToBlueprintFrame(undefined, true);
      const st = get();
      if (!st.tourBorrow) {
        const editing = Object.fromEntries([...MAP_FREE_FIELDS, ...MAP_FIELDS].map((key) => [key, st[key]])) as TourEditing;
        set({ tourBorrow: {
          editing, view: st.viewMode, assistant: st.assistantOpen, share: st.modals.share, shareTarget: st.shareTarget,
          map: st.gridState, history: st.commandExecutor?.markHistory() ?? null, locks: st.gridState?.lockedLayers ?? null,
          notes: notesShownOf(st.gridState),
        } });
      }
      if (pose.mode !== undefined && get().editMode.mode !== pose.mode) get().setEditMode({ mode: pose.mode });
      if (pose.view !== undefined && get().viewMode !== pose.view) get().setViewMode(pose.view);
      if (pose.share === null) get().setModal('share', false);
      else if (pose.share !== undefined) get().openShare(pose.share);
      if (pose.blueprint === 'strip') {
        get().backToBlueprintFrame(undefined, true);
        const step = get().blueprintStep;
        if (step.at === 'frame') get().leaveBlueprintFrame(step.id);
        get().foldBlueprintExplorer();
      }
    },
  };
};
