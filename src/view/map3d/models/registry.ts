/**
 * The 3D-model registry: the per-item 3D data from `config/catalog/models.ts`. Pure data (no three.js)
 * so the object-instance builder can ask `hasModel()` without pulling in the renderer.
 *
 * This module is the 3D view's only import of the model table, so the table's loaders ride in the
 * scene's lazy chunk. Each sidecar is fetched on its own: whether an item has a model is known at
 * once, its spec only after `loadModels` resolved for it, which the object layer, the ghost and the
 * scene's entry points await before building a mesh.
 *
 * An item with no `model3d` falls back to its category archetype (object-archetypes.ts), so adding a
 * bespoke model is purely additive: add the item's `<id>.model.json` sidecar.
 */
import type { DeckModelSpec, ModelSpec } from '../../../config/catalog/model-spec';
import { hasModelBody, loadedModel, loadModels, missingModels } from '../../../config/catalog/models';
import type { GridState } from '../../../core/model/types';
import { getKnownItems } from '../../../state/catalog';

export { loadModels, missingModels };

/** Whether the item has a bespoke model, fetched or not. */
export function hasModel(catalogId: string): boolean {
  return hasModelBody(catalogId);
}

/** The item's model once fetched (`loadModels`). */
export function getSpec(catalogId: string): ModelSpec | undefined {
  return loadedModel(catalogId)?.model3d;
}

/** The parts an item stands on its deck when placed as a platform object, once fetched. */
export function getDeckSpec(catalogId: string): DeckModelSpec | undefined {
  return loadedModel(catalogId)?.deckModel3d;
}

/** Fetches the models every object on `state`'s map draws with. */
export function loadMapModels(state: GridState): Promise<void> {
  return loadModels(Array.from(state.objects.values(), (obj) => obj.catalogId));
}

/** All catalogIds that have a bespoke 3D model, in catalog order (for tests / diagnostics). */
export function modeledIds(): string[] {
  return getKnownItems().filter((item) => hasModel(item.id)).map((item) => item.id);
}

/** Only terrain-coloured models need separate instance geometry at each elevation. */
export function modelGroupKey(catalogId: string, elevation: number): string {
  const dynamic = getSpec(catalogId)?.parts.some(part => part.terrainGradient);
  return `m:${catalogId}${dynamic ? `:${elevation}` : ''}`;
}
