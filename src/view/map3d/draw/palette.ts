/**
 * Colour mapping for the 3D preview. Every colour is sourced from an existing
 * constant: terrain, water and zones from `shared/terrain/palette.ts`, objects from
 * their own colour else their category's tint (the same hues as the deletion poofs).
 */
import type { CategoryId } from '../../../core/model/types';
import type { CellZone } from '../../../core/game/zones';
import { itemTint } from '../../shared/icon/item-tint';
import { numberToRgb01, hexStringToNumber } from '../../../core/base/color';
import { WATER, elevationColor, zoneColorOf, type Rgb } from '../../shared/terrain/palette';

export type { Rgb };

/** '#rrggbb' → [r,g,b] in 0..1. */
export function hexToRgb01(hex: string): Rgb {
  return numberToRgb01(hexStringToNumber(hex));
}

/** Land-mass tint for a given surface elevation (0 to `ELEVATION_MAX`). */
export function terrainColor(elevation: number): Rgb {
  return (elevationColor(elevation) ?? elevationColor(0)!).rgb;
}

/** Ground-slab tint for a zone; the ground's own colour for a value that names none. */
export function zoneColor(zone: CellZone): Rgb {
  return (zoneColorOf(zone) ?? elevationColor(0)!).rgb;
}

export function waterColor(): Rgb {
  return WATER.rgb;
}

/** An object's tint: its own colour, else its item's tint (`itemTint`), as the poofs pick theirs. */
export function objectColor(
  obj: { color?: string },
  item: { category: CategoryId; color?: string } | undefined,
): Rgb {
  return obj.color ? hexToRgb01(obj.color) : numberToRgb01(itemTint(item));
}
