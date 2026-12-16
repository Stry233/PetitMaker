/** What every lay pass shares: where the stencil sits, which cells it may write, its pieces and what a run reports. */
import type { GridState, MacroCoord, PlacedObject, Rotation } from '../../../../core/model/types';
import type { Stencil, StencilBudgetOutcome } from '../../recipe';
import { getCell } from '../../../../core/model/grid-model';
import { isBuildableZone } from '../../../../core/game/zones';
import { surfaceElevation } from '../../../../core/domain/terrain/terrain-surface';
import { generateObjectId } from '../../../../core/model/object-id';
import { covered } from '../stencil';
import { pieceTurn } from './piece';

export interface StencilResult {
  budget?: StencilBudgetOutcome;
  placed: number;
  skipped: number;
  /** shape/terrain runs: the surface tier the figure was written on. A glyph stands exactly one
   *  layer above it, so this is what a caller reports when it says where the text landed. */
  base?: number;
  /**
   * shape/terrain runs: covered cells left alone because they stand on a different surface than the
   * majority — a step through the middle of the word, or a pond under it. Reported rather than
   * mangled: a glyph laid across a step would either float or carve, and both are worse than a
   * shorter word.
   */
  offBase?: number;
  /**
   * shape/terrain runs: covered cells on the base whose own neighbourhood could not carry the layer
   * — the rim of a plateau, where the ground beside it falls too far for V-MTN-03 (or, for water,
   * anywhere the body would have an uncapped face).
   *
   * Separate from `offBase` because they are separate things to say: one is "your word crosses a
   * step", the other is "your word reaches the edge of the ground it stands on".
   */
  unsupported?: number;
  /**
   * shape/terrain runs: covered cells whose surface is already the tallest layer the grid has, so
   * the one above it does not exist. A run that writes nothing for this reason is otherwise
   * indistinguishable from one with nothing to write.
   */
  atCeiling?: number;
  /** How many of the placements were the decoration rather than the primary material. Absent when
   *  the picture is built from one material alone. */
  decorated?: number;
  /** color runs in a small box: how many cells were paved in a borrowed material because the picture's
   *  own palette had no hue for them — a region covered whole (`picture/small.ts:planBorrow`) or a bed
   *  inside a body the ground would not hold one over (`planColorFill`). */
  coated?: number;
}

/** Where the stencil's top-left cell sits on the map, what it may write to, and the map direction
 *  its top points (absent is north). */
export interface StencilPlacement { origin: MacroCoord; stencil: Stencil; allow?: ReadonlySet<number>; facing?: Rotation }

/** A piece of the picture at map cell `at`, standing on the surface there and turned with it. */
export function piece(state: GridState, facing: Rotation | undefined, catalogId: string, at: MacroCoord): PlacedObject {
  return {
    id: generateObjectId(), catalogId, position: at, rotation: pieceTurn(facing, catalogId),
    elevation: surfaceElevation(getCell(state.cells, at.x, at.y)?.terrain),
  };
}

/**
 * A cell the generator may write to at all: on the map, buildable ground, and inside the run's own
 * scope where it has one.
 *
 * The scope matters because a stencil is fitted to the region's bounding box rather than to the
 * region, and any region but a rectangle is smaller than its box.
 */
export function writable(state: GridState, x: number, y: number, allow?: ReadonlySet<number>): boolean {
  const cell = getCell(state.cells, x, y);
  if (!cell || !isBuildableZone(cell.zone)) return false;
  return !allow || allow.has(y * state.template.width + x);
}

/** The map cell under stencil cell `i`. */
export function mapCell({ origin, stencil }: StencilPlacement, i: number): MacroCoord {
  return { x: origin.x + (i % stencil.width), y: origin.y + ((i / stencil.width) | 0) };
}

/** Whether stencil cell `i` is part of the picture and lands on a cell this run may write. */
export function inFigure(state: GridState, placement: StencilPlacement, i: number): boolean {
  const { stencil, allow } = placement;
  if (!covered(stencil, i % stencil.width, (i / stencil.width) | 0)) return false;
  const at = mapCell(placement, i);
  return writable(state, at.x, at.y, allow);
}
