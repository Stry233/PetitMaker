/** The catalog signature every exported file and share code records: which items it may name, and the hash that tells a changed catalog. */
import type { CatalogItem } from '../../../core/model/types';
import { fnv1a32 } from '../../../core/base/hash';
import { getKnownItems } from '../../../state/catalog/catalog';
import { ANCHOR_LANDMARK } from '../../../core/game/profile';

/** The items a share code may name and its catalog signature lists: every known item but the anchor
 *  landmark's, which no share code has ever carried (the template lays it). */
export function signedCatalogItems(): CatalogItem[] {
  return getKnownItems().filter((it) => it.id !== ANCHOR_LANDMARK?.id);
}

/** The catalog signature a share code records: each signed item's id, footprint and category. */
export function catalogHash(): number {
  const sig = signedCatalogItems()
    .map((it) => `${it.id}:${it.width}x${it.height}:${it.category}`)
    .sort()
    .join(',');
  return fnv1a32(sig);
}
