/**
 * The end of a paint stroke, shared by the drawing tool and the Help Center's pictured strokes: the
 * post-stroke rules run back to the stroke's mark (reverting what they refuse), and the auto edge-trim
 * sweeps the cells that survived (`trimCommitted`), folded into the stroke's own undo entry.
 */
import { CommandType, type MacroCoord, type ValidationError } from '../../../core/model/types';
import { getCell } from '../../../core/model/grid-model';
import { roadLookup } from '../../../state/objects/object-index';
import type { Stroke } from '../../../core/commands/command-executor';
import type { AutoEdgeCut } from '../../../state/editing/vocabulary';
import { applyAutoEdgeCut, type EdgeCutCtx, type RoadStrokeCell } from '../../trim/auto-edge-cut';

interface StrokeFinish {
  stroke: Stroke;
  /** The terrain cells the stroke painted, and the road tiles it laid. */
  terrainCells: MacroCoord[];
  tileCells?: MacroCoord[];
  trim: AutoEdgeCut;
  /** Runs before the trim sweep, after the rules: a tool squares the cuts it drew while dragging. */
  beforeTrim?: () => void;
  /** The layers the user has hidden (`false`); the sweep leaves what stands on them as it is. */
  layerVisibility?: Readonly<Record<number, boolean>>;
}

interface StrokeOutcome {
  violations: ValidationError[];
  /** Whether anything of the stroke survived the rules, read before the trim sweep. */
  committed: boolean;
  /** The cells the trim sweep changed, which can lie outside the stroke. */
  trimmed: MacroCoord[];
}

/** `ctx` with the trims that would reshape terrain or a road on a hidden layer skipped, for the
 *  brush's and the eraser's sweeps alike. Locked layers are V-LOCK-01's to refuse. */
function visibleTrims(ctx: EdgeCutCtx, layerVisibility: Readonly<Record<number, boolean>> = {}): EdgeCutCtx {
  if (!Object.values(layerVisibility).includes(false)) return ctx;
  return {
    get state() { return ctx.state; },
    get roads() { return ctx.roads; },
    execute(command) {
      if (command.type === CommandType.TrimCorners) {
        const standing = command.layer === 'road'
          ? (ctx.roads ?? roadLookup(ctx.state))(command.x, command.y)?.elevation ?? 0
          : getCell(ctx.state.cells, command.x, command.y)?.terrain?.elevation ?? 0;
        if (layerVisibility[standing] === false || layerVisibility[command.patchOnly ? command.elevation : standing] === false) {
          return { success: false, errors: [] };
        }
      }
      return ctx.execute(command);
    },
  };
}

/** An edge-cut context that can open a savepoint, as a trim sweep runs in its own. */
export interface TrimCtx extends EdgeCutCtx {
  beginStroke(): Stroke;
}

/**
 * The auto edge-trim of the terrain cells and road tiles `stroke` changed after it committed, in its
 * own savepoint judged by the post-stroke rules: a trim they refuse is taken back whole, leaving the
 * stroke as it committed, and its violations returned; what stands folds into the stroke's single
 * undo entry. The brush and the eraser both finish through it.
 */
export function trimCommitted(
  ctx: TrimCtx, stroke: Stroke, trim: Exclude<AutoEdgeCut, 'off'>,
  cells: { terrain: readonly MacroCoord[]; tiles: readonly RoadStrokeCell[] }, layerVisibility?: Readonly<Record<number, boolean>>,
): { violations: ValidationError[]; trimmed: MacroCoord[] } {
  const sweep = ctx.beginStroke();
  const trimmed = applyAutoEdgeCut(visibleTrims(ctx, layerVisibility), trim, [...cells.terrain], cells.tiles);
  const violations = sweep.size > 0 ? sweep.commit() : [];
  if (violations.length > 0) sweep.rollback();
  // The commit left at most one entry, so a squaring and the trim fold into the stroke's own.
  if (stroke.size > 1) stroke.collapse();
  return { violations, trimmed: violations.length > 0 ? [] : trimmed };
}

export function finishPaintStroke(
  ctx: TrimCtx, { stroke, terrainCells, tileCells = [], trim, beforeTrim, layerVisibility }: StrokeFinish,
): StrokeOutcome {
  const violations = stroke.commit();
  const committed = stroke.size > 0;
  if (trim === 'off' || (terrainCells.length === 0 && tileCells.length === 0)) return { violations, committed, trimmed: [] };
  beforeTrim?.();
  const swept = trimCommitted(ctx, stroke, trim, { terrain: terrainCells, tiles: tileCells }, layerVisibility);
  return { violations: violations.length > 0 ? violations : swept.violations, committed, trimmed: swept.trimmed };
}
