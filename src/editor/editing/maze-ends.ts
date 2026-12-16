/*
 * The maze's two ends as recipe settings: the visitor's marks, the maze a landed run left standing,
 * and the way between its ends drawn over the map. Choosing the ends shows the marks and the way
 * together. The marks are the visitor's own cells: a run opens its gates at them and never moves them,
 * and a dropped mark lays the standing maze again with the new pair. The way is read afresh from the
 * map after every change to its history, through the corridors the run carved, so an edit that blocks
 * it takes it down, an undo that takes the maze back takes the way with it and a redo that puts the run
 * back brings it again.
 */
import { TERRAIN_GRID } from '../../core/game/profile';
import { cellSet } from '../../core/grid/grids';
import type { EditContext } from '../../core/commands/edit-context';
import type { HistoryEntry } from '../../core/commands/command-apply';
import type { GridState, MacroCoord } from '../../core/model/types';
import type { ResolvedMazeGates } from '../../tools/generation/recipe';
import {
  defaultMazeGates, latticeField, mazeFootprint, resolveEnd, standingMazeWay,
  type MazeEnd, type MazeField, type MazeFootprint, type StandingMaze,
} from '../../tools/generation/maze';
import { personBlockedMask } from '../../tools/reading';
import { host } from '../host/host';
import type { Outcome } from '../operations';
import { currentEditor } from '../live/context';
import { useEditorStore } from '../../state/store';
import { createSignal } from '../../core/base/signal';
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';

/** The maze's two marks over the map: the entrance and the exit, each where a run will take it. */
export interface MazeMarks { entrance: MazeEnd | null; exit: MazeEnd | null }

/** Where a maze over `scope` lays its lattice; null where none fits. */
export function mazeFootprintOn(grid: GridState | null, scope: MacroCoord[] | null, corridorWidth: number): MazeFootprint | null {
  return grid ? mazeFootprint(grid, scope, corridorWidth) : null;
}

/** Where `gates` stand on the footprint, resolved as a run resolves them, so a default gate out at
 *  sea is shown on the door the run will open. */
export function mazeMarks(grid: GridState, footprint: MazeFootprint, gates: ResolvedMazeGates, scope: MacroCoord[] | null): MazeMarks {
  const field = latticeField(grid, footprint, scope);
  const endOf = (c: MacroCoord | null): MazeEnd | null => (c ? resolveEnd(field, c) : null);
  return { entrance: endOf(gates.entrance), exit: endOf(gates.exit) };
}

/** The way between a standing maze's ends where a person can walk on `grid` as it stands, from the
 *  entrance to the exit, or null where nothing walkable joins them: what the editor draws over a
 *  landed run and a Help figure over its own. */
export function mazeWay(grid: GridState, maze: StandingMaze): MacroCoord[] | null {
  return standingMazeWay(grid, maze);
}

/** The lattice where a person can stand (`personBlockedMask`): a cell under a building or another
 *  object a person walks round takes no end, so a default end or a mark dropped there moves to the
 *  nearest corridor beside it. */
function standableField(grid: GridState, footprint: MazeFootprint, scope: MacroCoord[] | null): MazeField {
  const lattice = latticeField(grid, footprint, scope);
  const blocked = personBlockedMask(grid);
  const width = grid.template.width;
  return { ...lattice, walkable: (x, y) => lattice.walkable(x, y) && !blocked[y * width + x] };
}

/** The pair the marks start from before any is chosen, each on a cell a person can stand on. */
function standableDefaults(grid: GridState, footprint: MazeFootprint, scope: MacroCoord[] | null): ResolvedMazeGates {
  const field = standableField(grid, footprint, scope);
  const { entrance, exit } = defaultMazeGates(footprint);
  return { entrance: entrance && (resolveEnd(field, entrance)?.cell ?? null), exit: exit && (resolveEnd(field, exit)?.cell ?? null) };
}

export type MazeEndId = 'entrance' | 'exit';

/** The cell a dragged mark will take, or a null end where nothing can take it. */
export interface MazeGhost { which: MazeEndId; end: MazeEnd | null }

/** What the shelf draws and asks with this render. */
export interface MazeEndsView {
  /** Whether the visitor chooses the ends, which shows the marks and the way; off, the generator picks its own pair. */
  customEnds: boolean;
  /** The gates every run of the batch receives, or null where the generator picks them. */
  gates: ResolvedMazeGates | null;
  /** The marks to draw over the map; a dragged mark stays where it stood until the drop. */
  shown: MazeMarks | null;
  /** A dragged mark's ghost, or null with no drag. */
  ghost: MazeGhost | null;
}

/** `scope` is the painted region or null for the whole map. */
export interface MazeEndsInputs { maze: boolean; gridState: GridState | null; scope: MacroCoord[] | null; corridorWidth: number }

/** The editor the ends read and what they tell the visitor through. */
interface MazeEndsSource {
  /** The map the maze stands on, or null with none open. */
  editor(): EditContext | null;
  /** Calls `listener` after each change to the map's history; returns the stop. */
  onHistory(listener: () => void): () => void;
  /** Draws the way over `cells`, or takes it down for null. */
  drawWay(cells: MacroCoord[] | null): void;
  /** Says that no way joins the two ends. */
  sayNoWay(): void;
}

const LIVE_SOURCE: MazeEndsSource = {
  editor: currentEditor,
  onHistory: (listener) => useEditorStore.getState().eventBus.on('history-changed', listener),
  drawWay: (cells) => { if (cells) host.route.show(cellSet(TERRAIN_GRID, cells)); else host.route.clear(); },
  sayNoWay: () => { showToast(translate('generate.way_none'), 'warning'); },
};

/** What started a reading of the way: a run or the switch (`fresh`), an edit, or the shelf opening. */
type Reading = 'fresh' | 'edit' | 'quiet';

export interface MazeEndsController {
  subscribe(listener: () => void): () => void;
  /** Changes whenever the settings do. */
  version(): number;
  /** The view for this render's inputs. */
  view(inputs: MazeEndsInputs): MazeEndsView;
  /** The gates a run over these inputs receives, as `view` gives them, without drawing the marks. */
  gates(inputs: MazeEndsInputs): ResolvedMazeGates | null;
  /** Turns choosing the ends on, adopting the standing maze's pair, or off. */
  toggleEnds(): void;
  /** A mark is dragged over `cell`: its ghost shows the cell a drop there would give it. */
  dragEnd(which: MazeEndId, cell: MacroCoord): void;
  /** A mark is dropped on `cell`: the pair with that end where the drop puts it, which is written as
   *  the setting and which the caller lays a standing run again with; `nowhere` where nothing there
   *  can take an end, which leaves the pair as it was, and `unset` while no marks are shown. */
  dropEnd(which: MazeEndId, cell: MacroCoord): ResolvedMazeGates | 'nowhere' | 'unset';
  /** A run is on its way to the map, whose history changes then are its own. */
  landing(): void;
  /** A run landed with recipe number `seed`, or the landing ended without one (null). */
  landed(outcome: Outcome | null, run?: { seed: number | null }): void;
  /** The recipe number of the maze run standing on the map, which a drop lays again; null with none. */
  standingSeed(): number | null;
  /** The maze on the map is gone (Clear). */
  forgetLanded(): void;
  cancelDrag(): void;
  /** Starts drawing the way and reading the map's history; returns the stop, which takes the way down. */
  start(): () => void;
}

export function createMazeEnds(source: MazeEndsSource = LIVE_SOURCE): MazeEndsController {
  let customEnds = false;
  let chosen: ResolvedMazeGates | null = null;
  /** The last maze run landed: the map it is on, the history depth it left, its own history entry,
   *  what it laid, and whether it stands on the map now or waits on the redo history. */
  let standing: {
    map: GridState; depth: number; entry: HistoryEntry | undefined; seed: number | null; maze: StandingMaze | null; on: boolean;
  } | null = null;
  /** The pair the last landed maze run opened, which choosing the ends adopts. */
  let landedGates: ResolvedMazeGates | null = null;
  let way: MacroCoord[] | null = null;
  let inFlight = false;
  let dragging: MazeGhost | null = null;
  let version = 0;
  let stopHistory: (() => void) | null = null;
  /** The map the settings belong to; another map starts them over. */
  let map: GridState | null = null;
  /** How many times the map may have changed under the readings kept below: the grid is edited in
   *  place, so its identity never says so. */
  let edits = 0;
  const published = createSignal();
  let footprint: { key: readonly unknown[]; value: ReturnType<typeof mazeFootprintOn> } | null = null;
  let last: { inputs: MazeEndsInputs; view: MazeEndsView } | null = null;
  let marks: { key: readonly unknown[]; value: MazeMarks | null } | null = null;
  let standable: { key: readonly unknown[]; value: MazeField | null } | null = null;

  const changed = () => {
    version += 1;
    published.emit();
  };

  /** Reads the way off the map as it stands and draws it; a reading that loses it, or a fresh one
   *  that finds none, says so once. */
  function read(reading: Reading): void {
    if (!stopHistory) return;
    const kit = source.editor();
    const wanted = customEnds && standing?.on && kit && standing.map === kit.state;
    const next = wanted && standing!.maze ? mazeWay(kit!.state, standing!.maze) : null;
    const had = way !== null;
    way = next;
    source.drawWay(way);
    if (wanted && !next && (reading === 'fresh' || (reading === 'edit' && had))) source.sayNoWay();
  }

  /** An edit of the map: the way is read again, and the marks on show are drawn again where the
   *  edit may have moved one. */
  function edited(): void {
    read('edit');
    if (customEnds) changed();
  }

  function onHistory(): void {
    edits += 1;
    if (inFlight) return;
    const kit = source.editor();
    if (standing && kit && kit.state === standing.map) {
      // An undo past the run's own step takes the maze back, and with it the way; a redo that puts the
      // step back brings both again, until an edit replaces the redo history.
      const on = standing.entry !== undefined && kit.executor.getUndoEntries()[standing.depth - 1] === standing.entry;
      if (on || kit.executor.getRedoEntries().includes(standing.entry!)) {
        const was = standing.on;
        standing.on = on;
        if (on !== was) { read('quiet'); changed(); return; }
        edited();
        return;
      }
    }
    if (standing) {
      standing = null;
      landedGates = null;
      way = null;
      source.drawWay(null);
      changed();
      return;
    }
    edited();
  }

  /** Another map starts the settings over. */
  function follow(grid: GridState | null): void {
    if (!grid || grid === map) return;
    if (map !== null) { customEnds = false; chosen = null; standing = null; landedGates = null; dragging = null; way = null; }
    map = grid;
  }

  function footprintOf({ maze, gridState, scope, corridorWidth }: MazeEndsInputs) {
    const key = [maze, gridState, scope, corridorWidth, edits];
    if (!footprint || footprint.key.some((v, i) => !Object.is(v, key[i]))) {
      footprint = { key, value: maze ? mazeFootprintOn(gridState, scope, corridorWidth) : null };
    }
    return footprint.value;
  }

  /** The marks as a run will open them: a saved cell from another width, range or run is resolved
   *  onto this footprint, so the run receives the cells the marks show. */
  function marksOf(inputs: MazeEndsInputs): MazeMarks | null {
    follow(inputs.gridState);
    if (!inputs.maze || !customEnds || !inputs.gridState) return null;
    const fp = footprintOf(inputs);
    const key = [fp, inputs.gridState, inputs.scope, chosen, edits];
    if (!marks || marks.key.some((v, i) => !Object.is(v, key[i]))) {
      marks = { key, value: fp ? mazeMarks(inputs.gridState, fp, chosen ?? standableDefaults(inputs.gridState, fp, inputs.scope), inputs.scope) : null };
    }
    return marks.value;
  }

  /** Where an end dragged or dropped on `cell` stands, on the map the marks were last drawn for. The
   *  field is kept until that map changes, so a drag reads the whole map once and not at every move. */
  function endAt(cell: MacroCoord): MazeEnd | null {
    if (!last?.inputs.gridState) return null;
    const { gridState, scope } = last.inputs;
    const fp = footprintOf(last.inputs);
    const key = [fp, gridState, scope, edits];
    if (!standable || standable.key.some((v, i) => !Object.is(v, key[i]))) {
      standable = { key, value: fp ? standableField(gridState, fp, scope) : null };
    }
    return standable.value ? resolveEnd(standable.value, cell) : null;
  }

  function gatesOf(inputs: MazeEndsInputs): ResolvedMazeGates | null {
    const shown = marksOf(inputs);
    return shown ? { entrance: shown.entrance?.cell ?? null, exit: shown.exit?.cell ?? null } : null;
  }

  return {
    subscribe: (listener) => published.subscribe(listener),
    version: () => version,
    gates: gatesOf,
    view(inputs) {
      const gates = gatesOf(inputs);
      const shown = marksOf(inputs);
      const view = { customEnds, gates, shown, ghost: shown ? dragging : null };
      last = { inputs, view };
      return view;
    },
    toggleEnds() {
      if (customEnds) { customEnds = false; read('quiet'); changed(); return; }
      if (landedGates) chosen = landedGates;
      customEnds = true;
      read('fresh');
      changed();
    },
    dragEnd(which, cell) {
      if (!last?.view.shown) return;
      dragging = { which, end: endAt(cell) };
      changed();
    },
    dropEnd(which, cell) {
      const shown = last?.view.shown;
      if (!shown) return 'unset';
      const to = endAt(cell);
      dragging = null;
      const moved: ResolvedMazeGates | null = to && {
        entrance: which === 'entrance' ? to.cell : shown.entrance?.cell ?? null,
        exit: which === 'exit' ? to.cell : shown.exit?.cell ?? null,
      };
      if (moved) chosen = moved;
      changed();
      return moved ?? 'nowhere';
    },
    landing() { inFlight = true; },
    landed(outcome, run) {
      inFlight = false;
      edits += 1;
      if (!outcome) return;
      const kit = source.editor();
      const detail = outcome.detail?.kind === 'maze' ? outcome.detail : null;
      landedGates = detail?.gates ?? null;
      const depth = kit?.executor.historyDepth() ?? 0;
      standing = detail && kit
        ? { map: kit.state, depth, entry: kit.executor.getUndoEntries()[depth - 1], seed: run?.seed ?? null, maze: detail.standing ?? null, on: true }
        : null;
      read('fresh');
      changed();
    },
    standingSeed: () => (standing?.on ? standing.seed : null),
    forgetLanded() { standing = null; landedGates = null; read('quiet'); changed(); },
    cancelDrag() { dragging = null; changed(); },
    start() {
      stopHistory?.();
      stopHistory = source.onHistory(onHistory);
      // Edits made while nothing listened went unheard, so the marks on show are drawn again.
      edits += 1;
      read('quiet');
      if (customEnds) changed();
      return () => {
        stopHistory?.();
        stopHistory = null;
        if (way) source.drawWay(null);
        way = null;
      };
    },
  };
}

let live: MazeEndsController | null = null;

/** The live editor's ends, one per page, so the switch and the marks outlast the shelf closing on the
 *  same map. */
export function liveMazeEnds(): MazeEndsController {
  live ??= createMazeEnds();
  return live;
}

/** Starts the page's ends over, as a fresh page does. */
export function __resetLiveMazeEnds(): void {
  live = null;
}
