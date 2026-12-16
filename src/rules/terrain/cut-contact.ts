/**
 * V-CUT-01: Cut contact (pre-command)
 *
 * A block joined to a neighbour of its own kind and height, or a road joined to one of its own
 * material, shares part of the edge between them; a corner cut that would leave the two no shared
 * stretch of that edge is refused, and a road joined on opposite sides or on three stays square.
 *
 * The validator answers only for a cut of standing mass or of a road: asked about a fillet or
 * about a cut that removes its cell, it compares them with the neighbours of what stood before and
 * refuses cuts that hold, so those two are not judged here.
 */
import { CommandType } from '../../core/model/types';
import { getCell } from '../../core/model/grid-model';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../core/game/profile';
import { evidenceOn } from '../../core/grid/grids';
import { isEmptyCorners } from '../../core/model/corners';
import { validateCut } from '../../core/domain/edge-cut/cut-validator';
import { canonicalToActual, detectRoadConn } from '../../core/domain/edge-cut/road-cut-states';
import { roadLookup } from '../../state/objects/object-index';
import { definePreRule } from '../define';

export const cutContactRule = definePreRule({
  id: 'V-CUT-01',
  description: 'A corner cut must leave a block sharing part of each edge with a neighbour of its own kind and height, and a road with a neighbour of its own material; a road joined on opposite sides or on three sides stays square. Corner fillets and cuts that remove their cell are not judged.',
  appliesTo: [CommandType.TrimCorners],
  validate(cmd, state, fail) {
    if (cmd.type !== CommandType.TrimCorners || isEmptyCorners(cmd.afterCorners)) return [];
    const at = { x: cmd.x, y: cmd.y };
    const roads = roadLookup(state);
    if (cmd.layer === 'road') {
      const road = roads(cmd.x, cmd.y);
      if (!road) return [];
      // A road stores its corners turned to its joined side, or to its own rotation when it stands alone.
      const conn = detectRoadConn(roads, cmd.afterRotation === undefined ? road : { ...road, rotation: cmd.afterRotation });
      return validateCut(state, roads, at, 'road', canonicalToActual(cmd.afterCorners, conn))
        ? [] : [fail('error.cut_parts_road', evidenceOn(PLACEMENT_GRID, [at]))];
    }
    if (cmd.patchOnly || getCell(state.cells, cmd.x, cmd.y)?.terrain?.patchOnly) return [];
    return validateCut(state, roads, at, 'terrain', cmd.afterCorners) ? [] : [fail('error.cut_parts_terrain', evidenceOn(TERRAIN_GRID, [at]))];
  },
});
