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
import type { CatalogModel, DeckModelSpec, ModelSpec } from '../../../config/catalog/model-spec';
import { hasModelBody, loadedModel, loadModels, missingModels } from '../../../config/catalog/models';
import type { FencePose, FenceShapeName } from '../../../core/model/catalog/fence-joins';
import type { GridState } from '../../../core/model/types';
import { getKnownItems } from '../../../state/catalog/catalog';

export { loadModels, missingModels };

/** Whether the item has a bespoke model, fetched or not. */
export function hasModel(catalogId: string): boolean {
  return hasModelBody(catalogId);
}

/** The item's model once fetched (`loadModels`). */
export function getSpec(catalogId: string): ModelSpec | undefined {
  return loadedModel(catalogId)?.model3d;
}

/** Each fetched sidecar's resolved joined shapes; a sidecar never changes once loaded. */
const joinShapeCache = new WeakMap<CatalogModel, Map<FenceShapeName, ModelSpec>>();

/** One of a joining fence's shapes once fetched: its parts with `model3d`'s calibration fields. */
export function getJoinShape(catalogId: string, shape: FenceShapeName): ModelSpec | undefined {
  const model = loadedModel(catalogId);
  const body = model?.model3d;
  if (!body || !model.joinShapes) return undefined;
  if (shape === 'lone') return body;
  let shapes = joinShapeCache.get(model);
  if (!shapes) joinShapeCache.set(model, shapes = new Map());
  let spec = shapes.get(shape);
  if (!spec) {
    const indices = model.joinShapes[shape]?.parts;
    if (!indices) return undefined;
    const pool = model.joinParts ?? [];
    spec = { ...body, parts: indices.map((i) => body.parts[i] ?? pool[i - body.parts.length]!) };
    shapes.set(shape, spec);
  }
  return spec;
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

/** Only terrain-coloured models need separate instance geometry at each elevation; a joining fence's
 *  pose adds `|<shape>|<m or ->`, `m` when mirrored. */
export function modelGroupKey(catalogId: string, elevation: number, pose?: Pick<FencePose, 'shape' | 'mirror'>): string {
  const spec = pose ? getJoinShape(catalogId, pose.shape) : getSpec(catalogId);
  const dynamic = spec?.parts.some(part => part.terrainGradient);
  return `m:${catalogId}${dynamic ? `:${elevation}` : ''}${pose ? `|${pose.shape}|${pose.mirror ? 'm' : '-'}` : ''}`;
}
