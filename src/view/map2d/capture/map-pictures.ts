/**
 * The pictures a 2D map is drawn from, awaited: the icons of its objects, the tiles and surface
 * images of its roads and the road-band clipper. A capture is one pass with no later frame to show a
 * picture that lands after it, so both captures wait here first: the detached one before it builds
 * its layers, the live one before an export reads it.
 */
import type { GridState, PlacedObject } from '../../../core/model/types';
import { isCoatingItem } from '../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { iconArt, type IconArt } from '../../../assets/icon-urls';
import { surfaceImagesReady } from '../../shared/road/surface-image';
import { roadTileReady } from '../../shared/road/tile-texture';
import { roadMaterialSettled } from '../../shared/road/material';
import { decodeIcons } from '../draw/icon-texture';
import { objectSpriteArt } from '../draw/object-sprite';

/** Resolves once every picture `state` draws from, and each of `flagged`'s, has arrived or failed
 *  to: a picture that fails leaves its one sprite out and never a caller waiting. */
export async function mapPicturesReady(state: GridState, flagged: readonly PlacedObject[] = []): Promise<void> {
  const icons = new Set<IconArt>();
  const tiles = new Set<IconArt>();
  let banded = false;
  for (const obj of state.objects.values()) {
    const item = getCatalogItem(obj.catalogId);
    if (item?.roadMaterial) banded = true;
    const art = objectSpriteArt(obj, item);
    if (art) icons.add(art);
    // A road carries a colour, so it has no sprite: its art reaches the map as the fill of its
    // surface instead, one tile per material.
    const tile = isCoatingItem(item) ? item!.icon : undefined;
    const tileArt = tile ? iconArt(tile) : undefined;
    if (tileArt) tiles.add(tileArt);
  }
  // A flag carries the object's own picture (`overlay/placement-ghost.ts:paintItemSprite`).
  for (const obj of flagged) {
    const art = objectSpriteArt(obj, getCatalogItem(obj.catalogId));
    if (art) icons.add(art);
  }
  await Promise.all([
    surfaceImagesReady(Array.from(state.objects.values(), (obj) => getCatalogItem(obj.catalogId))), decodeIcons(icons),
    ...[...tiles].map((art) => roadTileReady(art)), ...(banded ? [roadMaterialSettled()] : []),
  ]);
}
