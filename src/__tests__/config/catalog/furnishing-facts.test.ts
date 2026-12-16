/** Every build-menu item says what it is for in a furniture set, and every series it names is one the
 *  registry lists, so a set can ask a part or a series and never an item. */
import { describe, expect, it } from 'vitest';
import { getKnownItems, itemRole } from '../../../state/catalog/catalog';
import { FURNISHING_FRONTS, FURNITURE_SERIES } from '../../../config/catalog/furnishing';

const items = getKnownItems();
const seriesIds = new Set(FURNITURE_SERIES.map((s) => s.id));

describe('furnishing facts', () => {
  it('give every build-menu item a known part, and no other item any', () => {
    const missing = items.filter((i) => itemRole(i) === 'decor' && !(i.furnishing && i.furnishing.part in FURNISHING_FRONTS)).map((i) => i.id);
    const stray = items.filter((i) => itemRole(i) !== 'decor' && i.furnishing).map((i) => i.id);
    expect(missing).toEqual([]);
    expect(stray).toEqual([]);
  });

  it('name only listed series, and every listed series has members', () => {
    const unknown = items.filter((i) => i.furnishing?.series && !seriesIds.has(i.furnishing.series)).map((i) => i.id);
    expect(unknown).toEqual([]);
    const named = new Set(items.flatMap((i) => (i.furnishing?.series ? [i.furnishing.series] : [])));
    expect(FURNITURE_SERIES.filter((s) => !named.has(s.id)).map((s) => s.id)).toEqual([]);
    expect(seriesIds.size).toBe(FURNITURE_SERIES.length);
  });
});
