/** The footprints record of frame 8 and of the blueprint set frame: the footprints of the items whose
 *  footprint differs from the baseline, as a map file records them (`save/admission/footprints.ts`). */
import { ImportError } from '../../save/admission/import-error';
import { recordFootprints, type RecordedFootprints } from '../../save/admission/footprints';
import { ByteWriter, ByteReader } from './bytes';
import { SHARE_CATALOG_ORDER, writeCatalogIndex, readCatalogIndex, shareCatalogIndex } from './catalog-order';

/** The flag a footprint side byte carries when the side holds a half cell; the low bits are then
 *  twice the side. A whole side is its own byte. */
const HALF_SIDE_FLAG = 0x80;

/** One footprint side as its byte: a whole side as itself, a side with a half cell as
 *  `HALF_SIDE_FLAG | (2 x side)`. */
const sideByte = (side: number): number => (Number.isInteger(side) ? side : HALF_SIDE_FLAG | (side * 2));

/** The side a footprint side byte names (`sideByte`). */
const byteSide = (byte: number): number => (byte & HALF_SIDE_FLAG ? (byte & ~HALF_SIDE_FLAG) / 2 : byte);
/** The footprints record of a map holding `objects`, one entry per item that needs one; empty when
 *  none does. An entry is the item's index in `SHARE_CATALOG_ORDER` (a u8, past the escape followed by
 *  a u16: `catalog-order.ts:writeCatalogIndex`), its width and its height, each a u8. Every shared item
 *  has an index, since the map stream names it by one. */
export function footprintsBytes(objects: readonly { catalogId: string }[], indexOf: (id: string) => number = shareCatalogIndex): Uint8Array {
  const recorded = recordFootprints(objects.map((o) => o.catalogId));
  if (!recorded) return new Uint8Array(0);
  const w = new ByteWriter();
  for (const [id, [width, height]] of Object.entries(recorded)) {
    writeCatalogIndex(indexOf(id), (v) => w.u8(v), (v) => w.u16(v));
    w.u8(sideByte(width));
    w.u8(sideByte(height));
  }
  return w.toBytes();
}

/** The footprints a record written by `footprintsBytes` names; an entry for an item past the share
 *  order refuses the record, or is passed over where `newerItems` is `'skip'`. */
export function readFootprints(bytes: Uint8Array, newerItems: 'refuse' | 'skip' = 'refuse'): RecordedFootprints {
  const r = new ByteReader(bytes, () => new ImportError('corrupt', 'Malformed footprints record.'));
  const out: RecordedFootprints = {};
  while (r.remaining() > 0) {
    const id = SHARE_CATALOG_ORDER[readCatalogIndex(() => r.u8(), () => r.u16())];
    if (id === undefined && newerItems === 'refuse') throw new ImportError('corrupt', 'Footprints record names an unknown item.');
    const side = [byteSide(r.u8()), byteSide(r.u8())] as [number, number];
    if (id !== undefined) out[id] = side;
  }
  return out;
}
