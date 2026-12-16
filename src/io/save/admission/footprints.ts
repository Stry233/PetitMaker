/**
 * The footprints a file's objects were written at. A file records the footprint of each item it holds
 * whose footprint differs from the baseline (`config/catalog/footprint-baseline.json`: every item's
 * first footprint, which a file recording none was written at), and a reader stands
 * an object written at another footprint where it stood (`state/objects/object-geometry.ts:resizedPosition`).
 * A change to an item's footprint therefore needs no migration: the catalog edit is the whole change.
 * A map's record covers the objects on the map; its undo history holds objects the map no longer
 * does, so the history records its own (`history-codec.ts`).
 */
import BASELINE_JSON from '../../../config/catalog/footprint-baseline.json';
import { isLandmarkItem } from '../../../core/model/planet/landmarks';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { resizedPosition } from '../../../state/objects/object-geometry';
import type { CatalogItem, MacroCoord, Rotation } from '../../../core/model/types';

/** An item's width and height at rotation 0, in placement cells, each a multiple of half a cell. */
export interface Footprint { readonly width: number; readonly height: number }

/** What a file records: `[width, height]` by catalog id. */
export type RecordedFootprints = Record<string, [number, number]>;

/** The footprint a file's object of catalog id `id` (as written) was written at, or undefined when
 *  it was written at the item's footprint now. */
export type WrittenFootprints = (id: string) => Footprint | undefined;

/** The footprints of objects that already stand at today's: read once already, or made in this session. */
export const STANDING_FOOTPRINTS: WrittenFootprints = () => undefined;

const BASELINE: Readonly<Record<string, readonly number[]>> = BASELINE_JSON;

const own = (table: object, id: string): boolean => Object.prototype.hasOwnProperty.call(table, id);

/** No footprint is larger: a recorded side beyond it is malformed and reads as unrecorded. */
const FOOTPRINT_MAX_SIDE = 255;

/** The smallest side a footprint takes: half a cell. */
const FOOTPRINT_MIN_SIDE = 0.5;

const isSide = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v * 2) && v >= FOOTPRINT_MIN_SIDE && v <= FOOTPRINT_MAX_SIDE;

/** The footprints a file holding objects of `ids` records: each item whose footprint is not its
 *  baseline one, an item newer than the baseline included; none when there is no such item. */
export function recordFootprints(ids: Iterable<string>): RecordedFootprints | undefined {
  const out: RecordedFootprints = {};
  for (const id of [...new Set(ids)].sort()) {
    const item = getCatalogItem(id);
    if (!item || isLandmarkItem(id)) continue;
    const base = BASELINE[id];
    if (!base || base[0] !== item.width || base[1] !== item.height) out[id] = [item.width, item.height];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** `recorded` as a record of footprints, or null when a file holds none there. */
export function footprintRecord(recorded: unknown): Record<string, unknown> | null {
  return recorded && typeof recorded === 'object' && !Array.isArray(recorded) ? recorded as Record<string, unknown> : null;
}

/** The footprint `table` records for `id`, or undefined when it records none or a malformed one. */
function recordedEntry(table: Record<string, unknown>, id: string): number[] | undefined {
  const entry = own(table, id) ? table[id] : undefined;
  return Array.isArray(entry) && entry.length === 2 && isSide(entry[0]) && isSide(entry[1]) ? entry as number[] : undefined;
}

/** The footprints a file whose record is `recorded` was written at: what it recorded, else the
 *  baseline. Untrusted: a malformed record or entry reads as unrecorded. */
export function writtenFootprints(recorded: unknown): WrittenFootprints {
  const table = footprintRecord(recorded) ?? {};
  return (id) => {
    const kept = recordedEntry(table, id) ?? (own(BASELINE, id) ? BASELINE[id] : undefined);
    return kept ? { width: kept[0]!, height: kept[1]! } : undefined;
  };
}

/**
 * The footprints an undo history that records none of its own was written at, in a file whose record
 * is `recorded` and whose map holds `objects` (the file's object list, untrusted). The releases that
 * wrote such a history recorded footprints for the map's objects alone, so the record answers for an
 * item the map holds: its entry, else the baseline. Of an item only the history holds it says nothing,
 * and no footprint but today's can be told, so that object stays where the file put it. A file with
 * no record was written at the baseline throughout.
 */
export function historyFootprintsOf(recorded: unknown, objects: unknown): WrittenFootprints {
  const written = writtenFootprints(recorded);
  const table = footprintRecord(recorded);
  if (!table) return written;
  const onMap = new Set<unknown>(Array.isArray(objects) ? objects.map((o: unknown) => (o && typeof o === 'object' ? (o as { catalogId?: unknown }).catalogId : undefined)) : []);
  return (id) => (recordedEntry(table, id) || onMap.has(id) ? written(id) : undefined);
}

/** An object as a reader holds it: `writtenId` is its catalog id as the file wrote it, which keys
 *  `WrittenFootprints`; `catalogId` is the id it reads as (a retired id's replacement). */
interface ReadObject {
  writtenId: string;
  catalogId: string;
  position: MacroCoord;
  rotation: Rotation;
  spanLength?: number;
}

/** Whether `obj` was written at a footprint other than `item`'s today (`item` defaults to the
 *  catalog's item for `obj.catalogId`). */
export function writtenAtOtherFootprint(obj: Pick<ReadObject, 'writtenId' | 'catalogId'>, written: WrittenFootprints, item?: CatalogItem): boolean {
  const was = written(obj.writtenId);
  const now = item ?? getCatalogItem(obj.catalogId);
  return !!was && !!now && (was.width !== now.width || was.height !== now.height);
}

/** Where `obj` stands: where it stood at the footprint `written` names for it, or where it was
 *  written when that is today's footprint or standing there would fail `inBounds`, the reader's own
 *  frame. `item` defaults to the catalog's item for `obj.catalogId`. */
export function standAtWrittenFootprint(
  obj: ReadObject, written: WrittenFootprints, inBounds: (at: MacroCoord) => boolean, item?: CatalogItem,
): MacroCoord {
  const was = written(obj.writtenId);
  if (!was) return obj.position;
  const sized = { catalogId: obj.catalogId, position: obj.position, rotation: obj.rotation, spanLength: obj.spanLength };
  const at = resizedPosition(sized, was, item ?? getCatalogItem(obj.catalogId));
  return inBounds(at) ? at : obj.position;
}
