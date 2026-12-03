/**
 * Every catalog item's declarative 3D model, one `<id>.model.json` sidecar beside its item JSON in
 * its category folder, found by file name; the anchor landmark's deck is `landmark.model.json`.
 *
 * Models are about 96% of the catalog's bytes, so they live apart from the item records the editor
 * parses at boot and the generation workers parse per worker, and each sidecar is its own lazy chunk,
 * fetched the first time something draws its item. Only the 3D model registry and the procedural
 * stylize renderer import this module, which keeps even its loader table in their lazy chunks; the
 * eager bundle and worker graph tests pin that. A Lite build carries each sidecar in the form of
 * `model-codec.ts`, its module decoding to the same spec when it loads.
 */
import type { CatalogModel } from './model-spec';
import anchorBody from './landmark.json';

type Load = () => Promise<CatalogModel>;

const idOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1, -'.model.json'.length);

// JSON imports type tuples as plain arrays, so each sidecar is asserted to the spec it was authored to.
const bodies = import.meta.glob<CatalogModel>('./*/*.model.json', { import: 'default' });
const anchorDeck = import.meta.glob<CatalogModel>('./landmark.model.json', { import: 'default' });

/** Keyed by catalog id; `landmark.model.json` holds the anchor landmark body's (`landmark.json`) deck. */
const loaders: ReadonlyMap<string, Load> = new Map<string, Load>([
  ...Object.entries(bodies).map(([path, load]): [string, Load] => [idOf(path), load]),
  ...Object.values(anchorDeck).map((load): [string, Load] => [anchorBody.id, load]),
]);
const bodyIds: ReadonlySet<string> = new Set(Object.keys(bodies).map(idOf));

/** The sidecars fetched so far, keyed by catalog id, for the page's life. */
const loaded = new Map<string, CatalogModel>();
/** Fetches on their way; a failed one is forgotten so the next ask fetches it afresh. */
const pending = new Map<string, Promise<void>>();

/** Whether the item has a bespoke body model, answered from file names without fetching it. */
export function hasModelBody(catalogId: string): boolean {
  return bodyIds.has(catalogId);
}

/** Every catalog id with a sidecar, in file order. */
export function modelSidecarIds(): string[] {
  return [...loaders.keys()];
}

/** The item's sidecar once fetched; undefined before then and for an item with none. */
export function loadedModel(catalogId: string): CatalogModel | undefined {
  return loaded.get(catalogId);
}

/** The ids among `catalogIds` whose sidecar exists and has not arrived yet. */
export function missingModels(catalogIds: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const id of catalogIds) if (loaders.has(id) && !loaded.has(id)) out.add(id);
  return [...out];
}

/** Fetches the sidecars of `catalogIds` not fetched yet; resolves once all have arrived and rejects
 *  if any fetch failed. Ids without a sidecar are ignored. */
export function loadModels(catalogIds: Iterable<string>): Promise<void> {
  const waits = missingModels(catalogIds).map((id) => {
    let wait = pending.get(id);
    if (!wait) {
      wait = loaders.get(id)!().then(
        (model) => { loaded.set(id, model); pending.delete(id); },
        (error: unknown) => { pending.delete(id); throw error; },
      );
      pending.set(id, wait);
    }
    return wait;
  });
  return waits.length === 0 ? Promise.resolve() : Promise.all(waits).then(() => {});
}

/** Forgets every fetched sidecar, so a test starts with none arrived. */
export function __resetLoadedModels(): void {
  loaded.clear();
  pending.clear();
}
