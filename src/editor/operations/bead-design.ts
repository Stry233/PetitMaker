/** The preview and the live placement use the same road commands and stroke validation. */
import type { EditContext } from '../../core/commands/edit-context';
import { surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { isBuildableZone } from '../../core/game/zones';
import { cellKey } from '../../core/grid/rect';
import { cloneGridState } from '../../core/model/grid-model';
import type { GridState, MacroCoord } from '../../core/model/types';
import { flatSweepOffenders } from '../../rules/placement';
import { createExecutor } from '../../state/executor';
import { getObjectIndex } from '../../state/object-index';
import type { BeadDesign, BeadSize } from '../../core/model/bead-design';
import { layMatchedStencilObjects } from '../../tools/generation/stencil';

/** Prefer an open rectangle near the centre to a centred canvas over the landmark or water.
 * A summed-area table scores every origin once; the real preview still runs the placement rules. */
export function suggestBeadOrigin(state: GridState, size: BeadSize, centre: MacroCoord): MacroCoord {
  const { width, height } = state.template;
  if (size.width > width || size.height > height) return centre;
  const occupied = getObjectIndex(state).byCell;
  const stride = width + 1;
  const totals = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const cell = state.cells[y]?.[x];
      if (cell && isBuildableZone(cell.zone) && !occupied.has(cellKey(x, y))) {
        const level = surfaceElevation(cell.terrain);
        if (!state.lockedLayers.has(level) && flatSweepOffenders(state, { x, y }, 1, 1, level).length === 0) row++;
      }
      totals[(y + 1) * stride + x + 1] = totals[y * stride + x + 1]! + row;
    }
  }
  let best = centre, room = -1, distance = Infinity;
  for (let y = 0; y <= height - size.height; y++) {
    for (let x = 0; x <= width - size.width; x++) {
      const top = y * stride + x, bottom = top + size.height * stride;
      const open = totals[bottom + size.width]! - totals[bottom]! - totals[top + size.width]! + totals[top]!;
      const fromCentre = (x - centre.x) ** 2 + (y - centre.y) ** 2;
      if (open > room || (open === room && fromCentre < distance)) {
        best = { x, y }; room = open; distance = fromCentre;
      }
    }
  }
  return best;
}

export function layBeadDesign(ctx: EditContext, design: BeadDesign, origin: MacroCoord) {
  const { state, executor } = ctx;
  const { width, height, cells } = design;
  return executor.transaction({ silent: true }, (stroke) => {
    const accepted: string[] = [];
    const result = layMatchedStencilObjects(state, { origin, width, height }, cells, (command) => {
      const validation = executor.execute(command);
      if (validation.success) accepted.push(command.object.id);
      return validation;
    });
    const violations = stroke.commit();
    // Post-stroke rules may take back placements, so report what actually survived the commit.
    if (violations.length === 0) return result;
    let placed = 0;
    for (const id of accepted) if (state.objects.has(id)) placed++;
    return { placed, skipped: result.skipped + result.placed - placed };
  });
}

/** Build the textured result on a copy, using the same rules and locks as the current map. */
export function previewBeadDesign(ctx: EditContext, design: BeadDesign, origin: MacroCoord) {
  const state = cloneGridState(ctx.state);
  const result = layBeadDesign({ state, registry: ctx.registry, executor: createExecutor(state, ctx.registry) }, design, origin);
  return { state, ...result };
}
