/** The record of an object that a map file and a blueprint file share. */
import { encodeCorners } from '../../../core/model/terrain-text';
import type { Corners, Rotation } from '../../../core/model/types';
import type { SaveObject } from '../format';

/** An object as a file writes one, a map's or a blueprint's: where it stands and how it is turned,
 *  its height under `heightKey` (a map's `elevation`, a blueprint's `rise`), its span, and its cut
 *  corners as their four-letter code, left out when none is cut. */
export function objectRecord<K extends 'elevation' | 'rise'>(
  o: { catalogId: string; x: number; y: number; rotation: Rotation; spanLength?: number; corners?: Corners }, heightKey: K, height: number,
): Pick<SaveObject, 'catalogId' | 'x' | 'y' | 'rotation' | 'spanLength' | 'corners'> & Record<K, number> {
  const corners = o.corners ? encodeCorners(o.corners) : undefined;
  return {
    catalogId: o.catalogId, x: o.x, y: o.y, rotation: o.rotation,
    ...({ [heightKey]: height } as Record<K, number>),
    ...(o.spanLength !== undefined ? { spanLength: o.spanLength } : {}),
    ...(corners ? { corners } : {}),
  };
}
