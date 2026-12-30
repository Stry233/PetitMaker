/* What carried terrain lays on another map: the mass a cell carries and the edge cuts it replays,
 * read by Change Planet's carry and by Blueprint placement alike. */
import type { CommandSink } from '../../../core/commands/command-sink';
import { trimTerrainCommand } from '../../../core/model/command-build';
import { copyCorners, isSquareCorners, mapCorners } from '../../../core/model/corners';
import { patchSupport, structuralTop } from '../../../core/domain/terrain/terrain-surface';
import { groundConvexCornerInWater } from '../../../core/domain/edge-cut/silhouette';
import { cutWithinLocks } from '../../../core/domain/edge-cut/trim-lock';
import { getCell } from '../../../core/model/grid-model';
import { TerrainType, type GridState, type MacroCoord, type TerrainCell, type TrimCornersCommand } from '../../../core/model/types';

/** The mass a source cell carries: a real block's full height, a Γ patch's real base (the fillet is
 *  cosmetic and is replayed as a corner), nothing for a `None` islet cut. −1 = no mass. */
export function carriedMass(t: TerrainCell): number {
  if (t.type === TerrainType.None) return -1;
  const top = structuralTop(t);
  if (t.type === TerrainType.Mountain) return top >= 1 ? top : -1;
  return t.patchOnly && top < 1 ? -1 : top;   // a from-empty water fillet holds no water
}

/**
 * The command that lays carried terrain `t`'s edge cuts at `at` on `state`, or null where the
 * terrain standing there is not what the cut describes: the same block at the same tier, or the
 * empty notch a from-empty fillet or a ground-islet cut needs, where `open()` says the empty cell
 * may take terrain at all. A block's cut was made for the place it came from, so it lands as the
 * locks here leave it (`cutWithinLocks`): a corner the terrain beside it now pins arrives square.
 */
function carriedCut(state: GridState, t: TerrainCell, at: MacroCoord, open: () => boolean): TrimCornersCommand | null {
  if (!t.corners) return null;
  const now = getCell(state.cells, at.x, at.y)?.terrain ?? null;
  const cut: TrimCornersCommand = trimTerrainCommand(at.x, at.y, copyCorners(t.corners));
  if (t.patchOnly) {
    const base = patchSupport(t);
    const standing = base < 1
      ? now === null && open()
      : !!now && !now.patchOnly && now.type === t.type && now.elevation === base;
    return standing ? { ...cut, patchOnly: true, terrainType: t.type, elevation: t.elevation, patchBase: base } : null;
  }
  // The islet cut carries no mass: anything standing here is not what it rounds.
  if (t.type === TerrainType.None) {
    if (now || !open()) return null;
    const corners = mapCorners(cut.afterCorners, (c, i) => (groundConvexCornerInWater(state, at.x, at.y, i) ? c : 'square'));
    return isSquareCorners(corners) ? null : trimTerrainCommand(at.x, at.y, corners);
  }
  if (!now || now.patchOnly || now.type !== t.type || now.elevation !== t.elevation) return null;
  return trimTerrainCommand(at.x, at.y, cutWithinLocks(state, at, cut.afterCorners));
}

/** A carried cell whose cut is to land at `at`; `open()` says whether the cell, empty, may take terrain. */
export interface CarriedCell { readonly t: TerrainCell; readonly at: MacroCoord; readonly open: () => boolean }

/**
 * Lays the edge cuts of `cells` on `state` through `execute`, once their mass stands: the fillets
 * first, so each block's cut meets the locks of the terrain as it ends up (water a fillet lays
 * beside a block changes which of its corners are pinned).
 */
export function layCarriedCuts(state: GridState, cells: readonly CarriedCell[], execute: CommandSink['execute']): void {
  for (const fillets of [true, false]) {
    for (const { t, at, open } of cells) {
      if (!!t.patchOnly !== fillets) continue;
      const cut = carriedCut(state, t, at, open);
      if (cut) execute(cut);
    }
  }
}
