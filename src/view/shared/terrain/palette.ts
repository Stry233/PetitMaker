/** The terrain, water and zone colours of `core/model/palette.ts`, parsed once at load: the 2D view
 *  reads each as a number, the 3D view as 0..1 RGB. Both run these per cell or per face. */
import { hexStringToNumber, numberToRgb01 } from '../../../core/base/color';
import { ELEVATION_COLORS, WATER_COLOR, ZONE_COLORS } from '../../../core/model/palette';
import type { CellZone } from '../../../core/game/zones';

/** A colour as 0..1 RGB channels. */
export type Rgb = readonly [number, number, number];

/** One palette colour in both forms. */
interface PaletteColor { readonly num: number; readonly rgb: Rgb }

const parse = (hex: string): PaletteColor => {
  const num = hexStringToNumber(hex);
  return { num, rgb: numberToRgb01(num) };
};

const ELEVATION = ELEVATION_COLORS.map(parse);
const ZONES = new Map(Object.entries(ZONE_COLORS).map(([zone, hex]) => [Number(zone), parse(hex)]));

/** The water colour. */
export const WATER: PaletteColor = parse(WATER_COLOR);

/** The land colour of surface elevation `elevation`, if the ramp reaches it. */
export function elevationColor(elevation: number): PaletteColor | undefined {
  return ELEVATION[elevation];
}

/** The colour of zone `zone`, if it has one of its own. */
export function zoneColorOf(zone: CellZone): PaletteColor | undefined {
  return ZONES.get(zone);
}
