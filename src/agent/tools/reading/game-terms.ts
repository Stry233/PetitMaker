/* The game's names and catalog facts the assistant's prompt and tool text read, each from its source:
 * zone words from `core/game/zones.ts`, a landmark by its catalog name, and the bridges' span from
 * their catalog traits. */
import { ANCHOR_LANDMARK } from '../../../core/game/profile';
import { isLaidLandmark } from '../../../core/model/planet/landmarks';
import type { PlacedObject } from '../../../core/model/types';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { bridgeSpanRange } from '../../../tools/placement';

export { BUILDABLE_ZONES, UNBUILDABLE_ZONES, ZONE_ORDER, zoneName } from '../../../core/game/zones';

/** `words` as an English list closed by `or`: `a, b or c`. */
export function orList(words: readonly string[]): string {
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/** The anchor landmark as the assistant reads it, by the English catalog name the user knows it
 *  under, or undefined for a game without one. Its object id is no word of the user's. */
export function anchorTerm(): string | undefined {
  const item = ANCHOR_LANDMARK && getCatalogItem(ANCHOR_LANDMARK.id);
  return item ? item.name.en : undefined;
}

/** A landmark its map lays, by its English catalog name; undefined for any other object. */
export function landmarkName(o: Pick<PlacedObject, 'locked' | 'catalogId'>): string | undefined {
  return isLaidLandmark(o) ? getCatalogItem(o.catalogId)?.name.en : undefined;
}

/** The fixed features a rejection names: locked objects, the anchor landmark and locked layers. */
export function fixedFeatures(): string {
  const anchor = anchorTerm();
  return anchor ? `Locked objects, the ${anchor} and locked layers` : 'Locked objects and locked layers';
}

/** The note a write's result carries on what it may not remove. */
export function lockedNote(): string {
  const anchor = anchorTerm();
  return anchor ? `Locked objects and the ${anchor} cannot be removed.` : 'Locked objects cannot be removed.';
}

/** The gap the catalog's bridges cross, as `min-max` cells. */
export function bridgeSpanText(): string {
  const span = bridgeSpanRange();
  return span ? `${span.min}-${span.max}` : '0';
}
