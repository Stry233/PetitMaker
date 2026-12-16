import { describe, expect, it } from 'vitest';
import BASELINE from '../../../config/catalog/footprint-baseline.json';
import { getKnownItems } from '../../../state/catalog/catalog';
import { isLandmarkItem } from '../../../core/model/planet/landmarks';

describe('the footprint baseline', () => {
  it('holds every catalog item, so a file recording none reads it at its first footprint', () => {
    const baseline: Record<string, unknown> = BASELINE;
    const missing = getKnownItems().filter((i) => !isLandmarkItem(i.id) && !(i.id in baseline)).map((i) => i.id);
    expect(missing, 'give each its first footprint in config/catalog/footprint-baseline.json; a row there never changes').toEqual([]);
  });
});
