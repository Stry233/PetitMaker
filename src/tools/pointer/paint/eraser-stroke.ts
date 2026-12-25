import type { Stroke } from '../../../core/commands/command-executor';
import { paintTrimMode } from './trim-mode';
import { entryCells } from '../../../core/commands/command-apply';
import { cellsOn } from '../../../core/grid/grid-convert';
import { TERRAIN_GRID } from '../../../core/game/profile';
import type { ValidationError } from '../../../core/model/types';
import { roadLookup } from '../../../state/objects/object-index';
import type { RoadStrokeCell } from '../../trim/auto-edge-cut';
import type { ToolContext } from '../runtime/types';
import { trimCommitted } from './stroke-finish';

/** The tiles `erased` took off the map, each as its cell and the surface lifted from it. */
function liftedTiles(erased: Stroke): RoadStrokeCell[] {
  return erased.entries().flatMap((entry) => {
    const back = new Set(entry.objectOps?.added.map((o) => o.id));
    return (entry.objectOps?.removed ?? []).filter((o) => !back.has(o.id))
      .map((o) => ({ x: o.position.x, y: o.position.y, lifted: o.catalogId }));
  });
}

/** Validate erasure before trimming its surviving footprint, then keep both in one undo step. */
export function finishEraserStroke(ctx: ToolContext, stroke: Stroke, erased: Stroke = stroke): ValidationError[] {
  const tile = ctx.arming.contentType === 'road';
  const changed = tile ? [] : erased.entries().flatMap(entryCells);
  const lifted = tile ? liftedTiles(erased) : [];
  const errors = stroke.commit();
  const trim = paintTrimMode(ctx);
  if (errors.length || trim === 'off' || stroke.size <= 0) return errors;
  const cells = { terrain: cellsOn(changed, TERRAIN_GRID), tiles: lifted };
  const host = { state: ctx.state, roads: roadLookup(ctx.state), execute: ctx.execute, beginStroke: ctx.beginStroke };
  return trimCommitted(host, stroke, trim, cells, ctx.arming.layerVisibility).violations;
}
