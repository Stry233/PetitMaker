/** Structural admission shared by map decoding and history restoration. */
import { CORNER_TRIMS, ROTATIONS, type CatalogItem, type Corners, type MacroCoord, type Rotation } from '../../../core/model/types';
import { isValidElevation } from '../../../core/model/terrain-text';
import { onItemGrid } from '../../../state/objects/object-geometry';
import { isFiniteNumber } from '../../../core/base/guards';
import { isLandmarkItem } from '../../../core/model/planet/landmarks';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { currentCatalogId } from '../../../config/catalog/retired-ids';
import { standAtWrittenFootprint, writtenAtOtherFootprint, type WrittenFootprints } from './footprints';
import { SPAN_MAX_LENGTH } from './limits';

export const isValidRotation = (r: unknown): r is Rotation => (ROTATIONS as readonly unknown[]).includes(r);

/** Four known corner trims. */
export const isValidCorners = (v: unknown): v is Corners =>
  Array.isArray(v) && v.length === 4 && v.every((t) => (CORNER_TRIMS as readonly unknown[]).includes(t));

interface ImportBounds { width: number; height: number }

interface ObjectGeometryInput {
  x: unknown;
  y: unknown;
  rotation: unknown;
  elevation: unknown;
  spanLength?: unknown;
}

/** Coordinates are anchors on the item's grid; span lengths are positive macro-cell counts. */
function isValidObjectGeometry(item: CatalogItem, object: ObjectGeometryInput, bounds?: ImportBounds): boolean {
  const { x, y, rotation, elevation, spanLength } = object;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !onItemGrid(item, x) || !onItemGrid(item, y)) return false;
  if (x < 0 || y < 0 || (bounds && (x >= bounds.width || y >= bounds.height))) return false;
  if (!isValidRotation(rotation) || !isValidElevation(elevation)) return false;
  return spanLength === undefined || (isFiniteNumber(spanLength) && Number.isInteger(spanLength) && spanLength >= 1
    && spanLength <= SPAN_MAX_LENGTH && (!bounds || spanLength <= Math.max(bounds.width, bounds.height)));
}

/** An object record a decoder may place: its current catalog id and item, and where it stands. */
/** `resized` is set when the record was written at another footprint than its item's today. */
interface AdmittedObject { catalogId: string; item: CatalogItem; position: MacroCoord; resized: boolean }

/**
 * The one admission of an object record, in the save's wire shape (`x`, `y`, a corner suffix): a
 * record, a registered non-landmark catalog id (retired ids read as their replacement), a
 * non-landmark id, geometry on the item's grid within `bounds`, and well-typed flags. An absent
 * elevation stands on the ground. `written` is the footprints the record's file was written at
 * (`footprints.ts:writtenFootprints`, or `STANDING_FOOTPRINTS` for a record already read): an object
 * it names another footprint for stands where it stood at that one, unless that leaves `bounds`.
 * Null rejects the record; each decoder settles the id itself.
 */
export function admitSaveObject(raw: unknown, bounds: ImportBounds | undefined, written: WrittenFootprints): AdmittedObject | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.catalogId !== 'string' || (typeof obj.id === 'string' && isLandmarkItem(obj.id))) return null;
  const catalogId = currentCatalogId(obj.catalogId);
  if (isLandmarkItem(catalogId)) return null;
  const item = getCatalogItem(catalogId);
  if (!item) return null;
  if (obj.patchOnly !== undefined && typeof obj.patchOnly !== 'boolean') return null;
  if (obj.corners !== undefined && typeof obj.corners !== 'string') return null;
  const geometry = { x: obj.x, y: obj.y, rotation: obj.rotation, elevation: obj.elevation === undefined ? 0 : obj.elevation, spanLength: obj.spanLength };
  if (!isValidObjectGeometry(item, geometry, bounds)) return null;
  const read = {
    writtenId: obj.catalogId, catalogId, position: { x: obj.x as number, y: obj.y as number },
    rotation: obj.rotation as Rotation, spanLength: obj.spanLength as number | undefined,
  };
  const position = standAtWrittenFootprint(read, written, (at) => isValidObjectGeometry(item, { ...geometry, ...at }, bounds), item);
  return { catalogId, item, position, resized: writtenAtOtherFootprint(read, written, item) };
}

/** What two admitted objects share exactly when they would stand as one: the same item at the same
 *  place, facing, height, span, cut corners and patch flag. A decoder keeps the first of each, since
 *  no map the rules built holds two (they overlap), and a file stacking copies would otherwise hand
 *  the load repair each one to take off and plan for. The fields are those `save/canonical.ts:objKey`
 *  orders by; that key's text is frozen and this one's is not. */
export function standingKey(o: {
  catalogId: string; x: number; y: number; rotation: number; elevation?: number; spanLength?: number; corners?: unknown; patchOnly?: boolean;
}): string {
  return `${o.catalogId}|${o.x}|${o.y}|${o.rotation}|${o.elevation ?? 0}|${o.spanLength ?? ''}|${o.corners === undefined ? '' : JSON.stringify(o.corners)}|${o.patchOnly ? 1 : 0}`;
}

/** Whether `raw` is a record of an item this build does not know: a catalog id, current or retired,
 *  that names no registered item, as a newer release's item does. */
export function namesUnknownItem(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const id = (raw as Record<string, unknown>).catalogId;
  return typeof id === 'string' && !isLandmarkItem(id) && !getCatalogItem(currentCatalogId(id));
}
