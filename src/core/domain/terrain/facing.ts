/* The facing an item takes when what it stands in is mirrored or turned: a rotatable item's front, a ramp's
 * downhill side, a bridge's span axis and a print's exits each turn by their own convention. */
import { normQuarters, turnRotation, type Orientation } from '../../base/coords';
import { mirrorExits, rotateExits } from '../../grid/directions';
import { hasTrait, isBridge, isRamp } from '../../model/catalog/traits';
import type { CatalogItem, Rotation } from '../../model/types';
import { turnBridgeRotation } from './bridge-span';
import { turnRampRotation } from './ramp-span';

/**
 * The facing an item takes when what it stands in is mirrored left to right. A bridge's rotation
 * names only the axis it spans, which a mirror keeps. A print with centreline exits takes the turn
 * whose exits are the mirror of its own. Otherwise a facing is a side: a ramp's downhill side, a
 * rotatable item's front (a house's door) and a footprint-turning landmark's landward edge all lie
 * along y at rotation 0, so the mirror negates the angle, keeping the footprint's width and height.
 * Any other item keeps its facing, as a turn carries it.
 */
export function mirroredFacing(rotation: Rotation, item: CatalogItem | undefined): Rotation {
  if (!item || isBridge(item)) return rotation;
  const negated = turnRotation(0, -rotation / 90);
  if (item.strokeConnections && item.rotatable) return mirroredExits(rotation, negated, item.strokeConnections, item.width === item.height);
  return isRamp(item) || item.rotatable || hasTrait(item, 'footprintTurn') ? negated : rotation;
}

/** The turn of a print whose exits at rotation 0 are `exits` that shows the mirror of what it shows
 *  at `rotation`: `negated` when that does, else the first that does, keeping the footprint's width
 *  and height unless it is square. */
function mirroredExits(rotation: Rotation, negated: Rotation, exits: number, square: boolean): Rotation {
  const want = mirrorExits(rotateExits(exits, rotation / 90));
  const shows = (r: Rotation): boolean => rotateExits(exits, r / 90) === want;
  if (shows(negated)) return negated;
  const found = ([0, 90, 180, 270] as const).find((r) => shows(r) && (square || r % 180 === rotation % 180));
  return found ?? negated;
}

/** The facing an item takes when what it stands in takes orientation `o`: mirrored first, then turned. */
export function orientedFacing(rotation: Rotation, item: CatalogItem | undefined, o: Orientation): Rotation {
  let out = o.mirror ? mirroredFacing(rotation, item) : rotation;
  for (let q = normQuarters(o.quarters); q > 0; q--) out = turnedFacing(out, item);
  return out;
}

/** The facing an item takes when what it stands in turns a quarter clockwise; an unknown item keeps it. */
export function turnedFacing(rotation: Rotation, item: CatalogItem | undefined): Rotation {
  if (!item) return rotation;
  if (isRamp(item)) return turnRampRotation(rotation);
  if (isBridge(item)) return turnBridgeRotation(rotation);
  return item.rotatable ? turnRotation(rotation, 1) : rotation;
}
