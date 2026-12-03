import { describe, expect, it } from 'vitest';
import BASELINE from '../../../config/catalog/footprint-baseline.json';
import { getKnownItems } from '../../../state/catalog';
import { isLandmarkItem } from '../../../core/model/landmarks';

describe('the footprint baseline', () => {
  it('holds every catalog item, so a file recording none reads it at its first footprint', () => {
    const baseline: Record<string, unknown> = BASELINE;
    const missing = getKnownItems().filter((i) => !isLandmarkItem(i.id) && !(i.id in baseline)).map((i) => i.id);
    expect(missing, 'append them with node scripts/internal/compat/write-footprint-baseline.mts').toEqual([]);
  });
});
