import { isSurfacePrint } from '../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../state/catalog/catalog';
import type { ToolContext } from '../runtime/types';

/** Per-cell artwork keeps its full square even when the pavement underneath is trimmed. */
export function paintTrimMode(ctx: ToolContext) {
  return ctx.arming.contentType === 'road' && isSurfacePrint(getCatalogItem(ctx.arming.tileMaterial)) ? 'off' : ctx.arming.autoEdgeCut;
}
