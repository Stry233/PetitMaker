/** Frame 8's footprints record: one byte per footprint side, a whole side as itself and a side with a
 *  half cell flagged, read back as the sides the catalog had. */
import { afterEach, describe, expect, it } from 'vitest';
import { decodeMapPayload, encodeMapPayload } from '../../../../io/share/codec/payload';
import { SHARE_CATALOG_ORDER } from '../../../../io/share/codec/catalog-order';
import { createGridState } from '../../../../core/model/template';
import { getMapTemplate } from '../../../../config/maps';
import { __setCatalogItem, getCatalogItem } from '../../../../state/catalog';
import { candidateObject } from '../../../../tools/objects';
import type { CatalogEntry } from '../../../../config/catalog/catalog-entry';

const META = { appVersion: 'footprints-test', saveVersion: 3 };
const ITEM = 'plant-agave';
const original: CatalogEntry = getCatalogItem(ITEM)!;
afterEach(() => { __setCatalogItem(original); });

/** The records a payload frame carries after its annotations, in frame order (frames 5 to 8). */
function laterRecords(frame: Uint8Array): Uint8Array[] {
  let at = 5;
  at += 1 + frame[at]!; // template id
  at += 8; // template and catalog hashes
  at += 1 + frame[at]!; // provenance record
  at += 32; // content hash
  const blob = (): Uint8Array => {
    const n = frame[at]! | (frame[at + 1]! << 8);
    const out = frame.subarray(at + 2, at + 2 + n);
    at += 2 + n;
    return out;
  };
  blob(); // generation note
  blob(); // annotations
  return Array.from({ length: frame[2]! - 4 }, blob);
}

async function footprintsOf(width: number, height: number) {
  __setCatalogItem({ ...original, width, height, traits: [...original.traits, { type: 'halfStep' }] });
  const state = createGridState(getMapTemplate('hexia'));
  const object = candidateObject(getCatalogItem(ITEM)!, { x: 3, y: 3 }, 0, state, { id: 'one' });
  state.objects.set(object.id, object);
  const bytes = await encodeMapPayload(state, null, META);
  return { record: laterRecords(bytes)[3], decoded: (await decodeMapPayload(bytes)).footprints };
}

describe('the footprints record', () => {
  const index = SHARE_CATALOG_ORDER.indexOf(ITEM);

  it('writes a whole side as its own byte', async () => {
    const { record, decoded } = await footprintsOf(3, 2);
    expect([...record!]).toEqual([index, 3, 2]);
    expect(decoded).toEqual({ [ITEM]: [3, 2] });
  });

  it('writes a side with a half cell as the flag and twice the side, and reads it back', async () => {
    const { record, decoded } = await footprintsOf(1.5, 0.5);
    expect([...record!]).toEqual([index, 0x80 | 3, 0x80 | 1]);
    expect(decoded).toEqual({ [ITEM]: [1.5, 0.5] });
  });
});
