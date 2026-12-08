/*
 * Laying a `Stencil` onto the map, in the two ways the shelf offers, and the one entry point that
 * chooses between them.
 *
 * Shape (the text mode) reads the stencil's coverage: the cells inside the glyph become terrain, or
 * carry an object each (`stencil-lay-shape.ts`). Colour (the image mode) ignores the shape and reads
 * each cell's colour, choosing the terrain whose own colour comes nearest — the elevation palette is a
 * green ramp, so a picture lands as a mosaic that is still a real, buildable map underneath — or the
 * nearest coloured item (`stencil-lay-color.ts`). A decoration, where the material asks for one, is
 * laid over either afterwards (`stencil-lay-decor.ts`).
 */
import { TerrainType } from '../../../core/model/types';
import type { Command, GridState, ValidationResult } from '../../../core/model/types';
import type { StencilPlan } from '../recipe';
import { getCatalogItem } from '../../../state/catalog';
import { terrainPalette } from './stencil';
import type { ColorEntry } from './stencil-palette';
import { budgetStencil } from './stencil-budget';
import { writable, type StencilPlacement, type StencilResult } from './stencil-lay';
import { layStencilLines, layStencilObjects, layStencilTerrain, shapeTiles } from './stencil-lay-shape';
import { layStencilColor, layStencilObjectColor, matchObjectColors } from './stencil-lay-color';
import { layStencilDecor } from './stencil-lay-decor';

export type { StencilResult } from './stencil-lay';
export { layStencilColor, layStencilObjectColor } from './stencil-lay-color';
export { layStencilDecor } from './stencil-lay-decor';

function layStencilPlan(
  state: GridState,
  plan: StencilPlan,
  maxElevation: number,
  executeCommand: (cmd: Command) => ValidationResult,
  matches?: (ColorEntry | null)[],
): StencilResult {
  const placement: StencilPlacement = {
    origin: plan.origin, stencil: plan.stencil, ...(plan.allow ? { allow: plan.allow } : {}), ...(plan.facing ? { facing: plan.facing } : {}),
  };
  const before = plan.decor?.palette.length ? new Set(state.objects.keys()) : null;
  // What the picture is told in, which is also what the decoration is measured against: a cell is
  // worth marking partly because this palette cannot say its colour.
  const primary = plan.objectPalette?.length
    ? plan.objectPalette
    : terrainPalette(Math.max(1, maxElevation), plan.water === 'palette');
  const result = ((): StencilResult => {
    if (plan.read === 'color') {
      // A palette of objects means the picture is built from them; without one it is coloured in
      // terrain, which is the same read against a much narrower set of hues. `maxElevation` is that
      // ramp's depth — how many greens the picture may be told in — and applies to this read alone.
      return plan.objectPalette?.length
        ? layStencilObjectColor(state, placement, plan.objectPalette, executeCommand, { contrast: plan.contrast ?? 1, matches })
        : layStencilColor(state, placement, executeCommand, {
          maxElevation, contrast: plan.contrast ?? 1, water: plan.water ?? 'none',
        });
    }
    if (plan.fill?.kind === 'stroke') return layStencilLines(state, placement, executeCommand);
    if (plan.fill?.kind === 'object') return layStencilObjects(state, placement, plan.fill.catalogId, executeCommand);
    // No height argument: a glyph is one layer on the region's own surface, so there is nothing for a
    // height to say.
    return layStencilTerrain(state, placement, plan.fill?.terrain ?? TerrainType.Mountain, executeCommand);
  })();

  // The decoration goes on after, over whatever the primary left standing — it marks the picture
  // rather than building it, and it is absent unless the material asks for one.
  if (plan.decor?.palette.length) {
    // What this run laid is the decoration's to move, and which marks may move a coating is the decor
    // pass's own decision (`layStencilDecor`): a mark can stand where the primary already tiled the
    // picture with an object, which for a picture built out of paths means taking the path's cell, since
    // nothing may stand on a coating (V-PLACE-COATED). Anything the run did not lay is left alone.
    const paved = Boolean(plan.objectPalette?.length);
    const laid = new Set([...state.objects.values()]
      .filter((object) => !before?.has(object.id))
      .map((object) => object.id));
    const extra = layStencilDecor(state, placement, plan.decor, executeCommand, { replaceable: laid, primary, paved });
    return {
      ...result,
      placed: result.placed + extra.placed,
      skipped: result.skipped + extra.skipped,
      decorated: extra.placed,
    };
  }
  return result;
}

function matchPlanObjects(state: GridState, plan: StencilPlan): (ColorEntry | null)[] {
  if (plan.read === 'color') return matchObjectColors(state, plan, plan.objectPalette ?? [], plan.contrast ?? 1, true);
  const matches: (ColorEntry | null)[] = Array(plan.stencil.width * plan.stencil.height).fill(null);
  const item = plan.fill?.kind === 'object' ? getCatalogItem(plan.fill.catalogId) : undefined;
  if (!item) return matches;
  for (const { x, y } of shapeTiles(plan.stencil, item.id, plan.facing)) {
    if (writable(state, plan.origin.x + x, plan.origin.y + y, plan.allow)) {
      matches[y * plan.stencil.width + x] = { catalogId: item.id, rgb: 0 };
    }
  }
  return matches;
}

/**
 * Run a whole plan: the one entry point the generator dispatch calls, so `read` and `fill` are
 * decided in one place rather than at each call site.
 */
export function runStencilPlan(
  state: GridState,
  plan: StencilPlan,
  maxElevation: number,
  executeCommand: (cmd: Command) => ValidationResult,
): StencilResult {
  const objectPrimary = plan.read === 'color' ? !!plan.objectPalette?.length : plan.fill?.kind === 'object';
  if (!objectPrimary) return layStencilPlan(state, plan, maxElevation, executeCommand);
  const prepared = budgetStencil(state, plan, candidate => matchPlanObjects(state, candidate));
  if (!prepared) return { placed: 0, skipped: 0, budget: 'blocked' };
  const result = layStencilPlan(state, prepared.plan, maxElevation, executeCommand, prepared.matches);
  return prepared.adapted ? { ...result, budget: 'adapted' } : result;
}
