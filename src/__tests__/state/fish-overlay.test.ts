/** The fish overlay's switches: the master and each water tag, and what turning one does to the others. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_FISH_OVERLAY, parseFishOverlay, withMaster, withTag } from '../../state/display/fish-overlay';

describe('fish overlay switches', () => {
  it('starts off with every tag on', () => {
    expect(DEFAULT_FISH_OVERLAY.on).toBe(false);
    expect(Object.values(DEFAULT_FISH_OVERLAY.tags).every(Boolean)).toBe(true);
  });

  it('turns the master on when a tag is turned on', () => {
    const none = { on: false, tags: { ...DEFAULT_FISH_OVERLAY.tags, river: false, waterfall: false, 'lake-low': false, 'lake-high': false } };
    expect(withTag(none, 'river', true)).toMatchObject({ on: true, tags: { river: true, waterfall: false } });
  });

  it('keeps every tag when the master is turned off, and shows only the tags that are on when it is turned back on', () => {
    const picked = withTag(withMaster(DEFAULT_FISH_OVERLAY, true), 'lake-high', false);
    const off = withMaster(picked, false);
    expect(off.tags).toEqual(picked.tags);
    expect(withMaster(off, true)).toEqual({ on: true, tags: picked.tags });
  });

  it('turns the master off with the last tag, and every tag on when the master is turned on with none', () => {
    let o = withMaster(DEFAULT_FISH_OVERLAY, true);
    for (const t of ['river', 'waterfall', 'lake-low', 'lake-high'] as const) o = withTag(o, t, false);
    expect(o.on).toBe(false);
    expect(withMaster(o, true)).toEqual({ on: true, tags: DEFAULT_FISH_OVERLAY.tags });
  });

  it('reads a stored record, and refuses what is not one', () => {
    expect(parseFishOverlay({ on: true, tags: { river: false } })).toMatchObject({ on: true, tags: { river: false, waterfall: true } });
    expect(parseFishOverlay({ on: true, tags: { river: false, waterfall: false, 'lake-low': false, 'lake-high': false } })?.on).toBe(false);
    expect(parseFishOverlay([])).toBeNull();
  });
});
