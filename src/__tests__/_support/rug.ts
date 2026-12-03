/** Rugs for the length of a test file: the catalog holds no rug yet, so two shipped items take a rug's
 *  traits while the file runs and give them back after. Their footprints and share indices stay their
 *  own, so files and share codes carry them as they are. */
import { afterAll, beforeAll } from 'vitest';
import { __setCatalogItem, getCatalogItem } from '../../state/catalog';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import type { PlacementTrait } from '../../core/model/types';

/** A 3 by 3 rug. */
export const RUG = 'decoration-moonlit-crane-plum-pavilion';
/** A 2 by 1 rug. */
export const RUNNER_RUG = 'decoration-emerald-garden-arch';
/** A 1 by 1 item for the ground only, as shipped. */
export const POST = 'decoration-laneway-signpost';
/** A 2 by 2 item for the ground only, as shipped. */
export const BONFIRE = 'decoration-wildwood-bonfire';

/** A rug's traits: the catalog's ground furniture, flat on grass or sand and keeping its roads, and a rug. */
const RUG_TRAITS: PlacementTrait[] = [
  { type: 'halfStep' }, { type: 'flat' }, { type: 'coatingSupport' },
  { type: 'groundZones', onGrass: true, onSand: true, acrossBoundary: false }, { type: 'rug' },
];

/** Gives the fixtures a rug's traits before the file's tests and the shipped items back after. */
export function lendRugTraits(): void {
  const originals = new Map<string, CatalogEntry>();
  beforeAll(() => {
    for (const id of [RUG, RUNNER_RUG]) {
      const item = getCatalogItem(id);
      if (!item) throw new Error(`no catalog item ${id}`);
      originals.set(id, item);
      __setCatalogItem({ ...item, traits: RUG_TRAITS });
    }
  });
  afterAll(() => { for (const item of originals.values()) __setCatalogItem(item); });
}
