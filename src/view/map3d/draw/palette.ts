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

/** The opacity of the water material: the sea, ground-level water, water sides and waterfalls. */
export const WATER_OPACITY = 0.8;

/** The opacity of raised water wherever it stands still, its surface and its open sides alike:
 *  clear enough for the ground under it to show. */
export const RAISED_WATER_OPACITY = 0.45;

/** The opacity of falling water: the same water a step denser, which is all that tells a waterfall
 *  from still water; the cliff still shows through it. */
export const FALL_OPACITY = 0.7;

/** The deeper blue under the sea's translucent surface, and the deep end of the water's own blues. */
export const DEEP_WATER: Rgb = hexToRgb01('#3f9ec9');

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The ground under raised water, drawn unlit in two tones of one family so that none of it goes
 *  dark and none glows: its bed, the water colour 60% of the way to the deep blue. */
export function bedColor(): Rgb {
  return mix(WATER.rgb, DEEP_WATER, 0.6);
}

/** And the walls of its basin, the banks under the surface: 90% of the way, a step darker than the bed. */
export function basinWallColor(): Rgb {
  return mix(WATER.rgb, DEEP_WATER, 0.9);
}

/** Ground of colour `ground` as it shows behind a waterfall: 65% of the way to the basin walls' tone,
 *  so the cliff's layers still tell through the water without turning it green. */
export function underWaterColor(ground: Rgb): Rgb {
  return mix(ground, basinWallColor(), 0.65);
}

/** An object's tint: its own colour, else its item's tint (`itemTint`), as the poofs pick theirs. */
export function objectColor(
  obj: { color?: string },
  item: { category: CategoryId; color?: string } | undefined,
): Rgb {
  return obj.color ? hexToRgb01(obj.color) : numberToRgb01(itemTint(item));
}
