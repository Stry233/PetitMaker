/** The footprints a file records and reads back: sides in multiples of half a cell, anything else read
 *  as unrecorded. */
import { afterEach, describe, expect, it } from 'vitest';
import { recordFootprints, writtenFootprints } from '../../../io/save/footprints';
import { __setCatalogItem, getCatalogItem } from '../../../state/catalog';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';

const ITEM = 'plant-agave';
const original: CatalogEntry = getCatalogItem(ITEM)!;
afterEach(() => { __setCatalogItem(original); });

describe('recorded footprints', () => {
  it('records and reads back a footprint with a half-cell side', () => {
    __setCatalogItem({ ...original, width: 1.5, height: 0.5, traits: [...original.traits, { type: 'halfStep' }] });
    const recorded = recordFootprints([ITEM]);
    expect(recorded).toEqual({ [ITEM]: [1.5, 0.5] });
    expect(writtenFootprints(JSON.parse(JSON.stringify(recorded)))(ITEM)).toEqual({ width: 1.5, height: 0.5 });
  });

  it.each([[[1.25, 1]], [[0, 1]], [[1, -0.5]], [[1, 256]]])('reads a side off the half grid or out of range (%j) as unrecorded', (entry) => {
    expect(writtenFootprints({ [ITEM]: entry })(ITEM)).toEqual({ width: 1, height: 1 });
  });
});
