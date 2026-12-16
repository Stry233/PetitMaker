import type { Stroke } from '../../../core/commands/command-executor';
import { paintTrimMode } from './trim-mode';
import { entryCells } from '../../../core/commands/command-apply';
import { cellsOn } from '../../../core/grid/grid-convert';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../../core/game/profile';
import type { ValidationError } from '../../../core/model/types';
import { roadLookup } from '../../../state/objects/object-index';
import type { ToolContext } from '../runtime/types';
import { trimCommitted } from './stroke-finish';

/** Validate erasure before trimming its surviving footprint, then keep both in one undo step. */
export function finishEraserStroke(ctx: ToolContext, stroke: Stroke, erased: Stroke = stroke): ValidationError[] {
  const changed = erased.entries().flatMap(entryCells);
  const tile = ctx.arming.contentType === 'road';
  const errors = stroke.commit();
  const trim = paintTrimMode(ctx);
  if (errors.length || trim === 'off' || stroke.size <= 0) return errors;
  const cells = { terrain: tile ? [] : cellsOn(changed, TERRAIN_GRID), tiles: tile ? cellsOn(changed, PLACEMENT_GRID) : [] };
  const host = { state: ctx.state, roads: roadLookup(ctx.state), execute: ctx.execute, beginStroke: ctx.beginStroke };
  return trimCommitted(host, stroke, trim, cells, ctx.arming.layerVisibility).violations;
}
