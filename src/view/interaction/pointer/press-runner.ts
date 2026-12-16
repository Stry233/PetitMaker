/**
 * The runner of a press, shared by the live pointer machine and a sandbox world: how the facts
 * `resolvePress` reads are gathered, and which mechanism each intent of its plan reaches.
 *
 * A side states its surroundings once, in three parts: what the editor's session holds
 * (`PressReadings`), the map with the view and the tools under the pointer (`PressGround`) and
 * where the plan's effects land (`PressEffects`). The clock is the side's own record of the press
 * (`P`): the machine's carries its pointer event, a sandbox world's is stepped by its figure.
 * When an arm of a plan runs stays each side's: the machine arms a mouse press's tap and drag on
 * the way down and times a waiting one, a sandbox world is told of each step.
 */
import { cellAtPoint } from '../../../core/grid/pointer';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { rectContains } from '../../../core/grid/rect';
import type { GridCell, GridId, MapPoint } from '../../../core/grid/grids';
import type { GridState, MacroCoord } from '../../../core/model/types';
import type { InputMode } from '../../../platform/device/input-mode';
import type { ToolArming } from '../../../state/editing/arming';
import { groupUnder, selectedGroupFrame } from '../../../state/selection/placed-groups';
import { sameSelection, type BlockRef } from '../../../state/selection/selection';
import { isDraggableObject } from '../../../tools/objects';
import { toolDeclares, type ToolManager } from '../../../tools/pointer/manager';
import { resolvePointer, type Tool, type ToolContext, type ViewProjection } from '../../../tools/pointer/runtime';
import { groupProbeOf } from '../selection-hover';
import { pointerTarget, type PointerTarget } from '../press/pointer-target';
import type { PressFacts, PressIntent } from '../press/press-plan';

/** What a press reads of the editor's session as it lands. */
export interface PressReadings {
  /** The arming of the tool in hand (`state/editing/arming.ts`). */
  arming: ToolArming;
  /** The selection and the placed blueprints it may be, as `state/selection/placed-groups.ts` reads them. */
  groups: Parameters<typeof groupUnder>[0];
  copyHeld: boolean;
  selectingRegion: boolean;
  panDragHeld: boolean;
  multiSelectHeld: boolean;
  moveLatched: boolean;
  lookOnly: boolean;
  walks: boolean;
  takesPointer: boolean;
}

/** What one press places under `arming` (`PressFacts.armedPlacement`): the armed catalog item, else
 *  what the tool in hand declares armed. */
export function armedPlacement(arming: ToolArming): string | null {
  return arming.armedItem ?? toolDeclares(arming.tool).armedPlacement(arming);
}

/** The map a press lands on, with the view and the tools the pointer is over. */
interface PressGround {
  map: GridState;
  view: { projection: ViewProjection };
  /** Null where no tool set is live: the press then asks no tool. */
  tools: Pick<ToolManager, 'getActiveTool' | 'getContext'> | null;
  /** What stands on a shown floor (`state/selection/selection.ts:shownOn`); left out, everything does. */
  shown?: (ref: BlockRef) => boolean;
}

/** What is under the pointer at one screen position, resolved once. */
export interface PressProbe {
  point: MapPoint;
  /** The placement-grid cell under the pointer. */
  macro: GridCell<typeof PLACEMENT_GRID>;
  target: PointerTarget;
  tool: Tool | undefined;
  /** A copy of the live context: `resolvePointer` writes the probed point into it, and the live one
   *  belongs to whatever stroke is in progress. */
  ctx: ToolContext | null;
  /** The cell the active tool resolves the pointer to, on its own grid. */
  toolCoord: GridCell<GridId>;
}

/** Resolves what is under screen (x, y) of `ground`: one projection, one object pick (a mesh
 *  raycast in 3D). */
export function probeGround(ground: PressGround, x: number, y: number): PressProbe {
  const { projection } = ground.view;
  const point = projection.screenToPoint(x, y);
  const macro = cellAtPoint(point, PLACEMENT_GRID);
  // Mesh-precise pick first (a tree's canopy selects the tree), then the footprint test, which
  // covers flat items and views without mesh picking.
  const target = pointerTarget(ground.map, point, projection.pickObject?.(x, y) ?? undefined, ground.shown);
  const tool = ground.tools?.getActiveTool();
  const context = ground.tools?.getContext();
  const ctx = context ? { ...context } : null;
  const toolCoord = ctx && tool ? resolvePointer(ground.view, tool, ctx, x, y).cell : macro;
  return { point, macro, target, tool, ctx, toolCoord };
}

/** Everything `resolvePress` needs of a press by `button` in `inputMode`, from the session's
 *  readings and what the pointer is over. */
export function gatherPressFacts(button: number, inputMode: InputMode, readings: PressReadings, probe: Omit<PressProbe, 'point'>): PressFacts {
  const { macro, tool, ctx, toolCoord } = probe;
  const { hit, terrain, pick } = probe.target;
  const { arming, groups } = readings;
  // Keyed by the arming's tool type, as the selection rules are: they hold with no live tool too.
  const declared = toolDeclares(arming.tool);
  const toolGrabs = !!(ctx && (tool?.grabAt?.(macro, ctx) ?? false));
  const placed = selectedGroupFrame(groups);
  const under = groupUnder(groups, groupProbeOf(probe.target, macro));
  return {
    button,
    inputMode,
    selectMode: declared.selectMode(arming),
    brush: declared.brush,
    armedPlacement: armedPlacement(arming),
    copyHeld: readings.copyHeld,
    selection: groups.selection,
    selectingRegion: readings.selectingRegion,
    panDragHeld: readings.panDragHeld,
    multiSelectHeld: readings.multiSelectHeld,
    moveLatched: readings.moveLatched,
    macro,
    terrain,
    pick,
    hit: hit ? { id: hit.id, draggable: isDraggableObject(hit), locked: !!hit.locked } : null,
    placementAllowed: !tool?.canActAt || !ctx || tool.canActAt(toolCoord, ctx),
    toolGrabs,
    toolSelects: !!(ctx && (tool?.selects?.(ctx) ?? false)),
    toolSelectHit: (ctx && tool?.selectHit) ? tool.selectHit(macro, ctx) : null,
    pendingGesture: (ctx ? tool?.hasPending?.(ctx) : false) ?? false,
    inPlacement: !!placed && rectContains(placed, macro.x, macro.y),
    group: under ? { refs: under.refs, selected: sameSelection(groups.selection, under.refs) } : null,
    clickOnlyStroke: !!(ctx && tool?.clickOnly?.(macro, ctx)),
    armedStrokes: !!(ctx && tool?.strokes?.(ctx)),
    lookOnly: readings.lookOnly,
    walks: readings.walks,
    takesPointer: readings.takesPointer,
  };
}

type IntentOf<K extends PressIntent['kind']> = Extract<PressIntent, { kind: K }>;

/**
 * Where a plan's effects land, one mechanism per member. `P` is the side's record of the press an
 * intent runs for. The four `…OnTap` members are what a tap of the press does to the selection:
 * a side that runs a tap's arms before the tap is known keeps them for the release.
 */
export interface PressEffects<P> {
  /** An intent that acts on the map is about to run; the camera's moves and a gesture put away are
   *  not announced. */
  beginMapPress(): void;
  panCamera(press: P, source: IntentOf<'pan-camera'>['source']): void;
  zoomIn(press: P): void;
  takePointer(press: P): void;
  aimTeleport(press: P): void;
  paintRegion(press: P): void;
  cancelPending(press: P): void;
  strokeTool(press: P): void;
  previewPlacement(press: P): void;
  select(blocks: readonly BlockRef[], pick?: MacroCoord): void;
  pickCell(cell: MacroCoord): void;
  toggle(block: BlockRef): void;
  deselectOnTap(press: P): void;
  collapseOnTap(press: P, id: string): void;
  toggleOnTap(press: P, block: BlockRef): void;
  /** The drag carries the selection by its member `anchorId`, or with `copy` a copy of it. */
  dragSelection(press: P, anchorId: string, copy: boolean): void;
  /** The drag carries the placed blueprint the selection is, or with `copy` a copy of it. */
  dragPlacement(press: P, copy: boolean): void;
  bandSelect(press: P, from: MacroCoord): void;
  openMenu(press: P, block: BlockRef): void;
}

/** The intents that only move the camera or put a gesture away, which act on nothing on the map. */
const VIEW_ONLY_INTENTS: ReadonlySet<PressIntent['kind']> = new Set(['pan-camera', 'zoom-in', 'cancel-pending', 'paint-region', 'take-pointer', 'aim-teleport']);

/** Performs one intent of `press`'s plan: every mechanism a side has, addressed by name. */
export function runIntent<P>(effects: PressEffects<P>, intent: PressIntent, press: P): void {
  if (!VIEW_ONLY_INTENTS.has(intent.kind)) effects.beginMapPress();
  switch (intent.kind) {
    case 'pan-camera': effects.panCamera(press, intent.source); return;
    case 'zoom-in': effects.zoomIn(press); return;
    case 'take-pointer': effects.takePointer(press); return;
    case 'aim-teleport': effects.aimTeleport(press); return;
    case 'paint-region': effects.paintRegion(press); return;
    case 'cancel-pending': effects.cancelPending(press); return;
    case 'tool-stroke': effects.strokeTool(press); return;
    case 'preview-placement': effects.previewPlacement(press); return;
    case 'select': effects.select([intent.block], intent.pick); return;
    case 'select-group': effects.select(intent.blocks); return;
    case 'pick-cell': effects.pickCell(intent.cell); return;
    case 'toggle-select': effects.toggle(intent.block); return;
    case 'deselect': effects.deselectOnTap(press); return;
    case 'collapse-select': effects.collapseOnTap(press, intent.id); return;
    case 'toggle-on-release': effects.toggleOnTap(press, intent.block); return;
    case 'move-selection': effects.dragSelection(press, intent.anchorId, false); return;
    case 'copy-selection': effects.dragSelection(press, intent.anchorId, true); return;
    case 'move-placement': effects.dragPlacement(press, false); return;
    case 'copy-placement': effects.dragPlacement(press, true); return;
    case 'band-select': effects.bandSelect(press, intent.from); return;
    case 'context-menu': effects.openMenu(press, intent.block); return;
    default: intent satisfies never;
  }
}
