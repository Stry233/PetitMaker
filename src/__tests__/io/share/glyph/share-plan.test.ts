// The code a share picture gets depends on the page it stands on: a map that fits a robust ribbon is
// written as every release wrote it, a larger one takes a band as tall as it needs, and the class the
// picture claims never rises with the page's height.
import { describe, it, expect } from 'vitest';
import { buildShareCode, importFromRaster } from '../../../../io/share';
import { encodePlannedGlyph } from '../../../../io/share/glyph/encode';
import { readGlyph } from '../../../../io/share/glyph/decode';
import { planShare, type SharePage } from '../../../../io/share/glyph/planner';
import { choosePlan } from '../../../../io/share/glyph/profiles';
import { canonicalize, canonicalBytes } from '../../../../io/save/canonical';
import { exportable } from '../../../_support/exportable';
import { handEditedCase } from '../corpus';
import { META, inComposition } from '../composed-png';

const MODULE_BASE = 12;
/** A Standard page whose height with one ribbon is `withRibbon` px. */
const page = (withRibbon: number): SharePage => ({ width: 1600, rest: withRibbon - 26 * MODULE_BASE });
const told = (length: number, on: SharePage, moduleBase = MODULE_BASE) => {
  const planned = planShare(length, moduleBase, on);
  return planned && { id: planned.plan.profile.id, band: planned.plan.gridRows * moduleBase, survives: planned.survives };
};

describe('the planner of a share picture\'s code', () => {
  it('writes a map that fits a robust ribbon as before', () => {
    for (const length of [1, 446, 447, 1_784, 1_785, 4_014, 4_015, 7_136]) {
      const planned = planShare(length, MODULE_BASE, page(1716))!;
      expect(planned.plan.profile, `${length} bytes`).toBe(choosePlan(length)!.profile);
      expect(planned.survives).toBe('robust');
    }
  });

  it('gives the default page its robust and ordinary limits', () => {
    const on = page(1716);
    expect(told(7_137, on)).toMatchObject({ id: 37, survives: 'robust' });
    expect(told(27_667, on)).toEqual({ id: 37, band: 912, survives: 'robust' });
    expect(told(27_668, on)).toMatchObject({ id: 38, survives: 'robust' });
    expect(told(29_062, on)).toEqual({ id: 38, band: 1620, survives: 'robust' });
    expect(told(29_063, on)).toMatchObject({ id: 37, survives: 'ordinary' });
    expect(told(49_638, on)).toEqual({ id: 37, band: 1560, survives: 'ordinary' });
    expect(told(49_639, on)).toBeNull();
  });

  it('takes a taller page\'s height out of the band', () => {
    expect(told(22_384, page(1872))).toEqual({ id: 37, band: 756, survives: 'robust' });
    expect(told(44_355, page(1872))).toEqual({ id: 37, band: 1404, survives: 'ordinary' });
    expect(told(44_356, page(1872))).toBeNull();
    // The tallest page keeps a robust band at 4 px modules and one payload bit to a parity bit.
    expect(told(7_550, page(3076))).toEqual({ id: 39, band: 756, survives: 'robust' });
    expect(told(17_166, page(3076))).toEqual({ id: 38, band: 996, survives: 'ordinary' });
    expect(told(17_167, page(3076))).toBeNull();
  });

  it('never lets a taller page claim more than a shorter one', () => {
    const rank = (length: number, withRibbon: number): number => {
      const survives = planShare(length, MODULE_BASE, page(withRibbon))?.survives;
      return survives === 'robust' ? 2 : survives === 'ordinary' ? 1 : 0;
    };
    for (const length of [3_000, 9_000, 20_000, 28_000, 40_000]) {
      for (let height = 1500; height < 3200; height += 100) expect(rank(length, height + 100), `${length} B on ${height + 100}`).toBeLessThanOrEqual(rank(length, height));
    }
  });

  it('gives the High size, whose base cell is 18 px, only bands of whole-pixel modules', () => {
    const high: SharePage = { width: 2400, rest: Math.round((1716 - 312) * 1.5) };
    // 3 px modules at Standard are 4.5 px here, so the 4 px profile (6 px here) serves from the ribbon's limit on.
    expect(told(7_137, high, 18)).toMatchObject({ id: 38, survives: 'robust' });
    expect(told(29_062, high, 18)).toEqual({ id: 38, band: 2430, survives: 'robust' });
    expect(told(43_031, high, 18)).toEqual({ id: 38, band: 3528, survives: 'ordinary' });
    expect(told(43_032, high, 18)).toBeNull();
    // A base cell of 24 px, as a wide Original has, plans as Standard does.
    const original: SharePage = { width: 3200, rest: (1716 - 312) * 2 };
    expect(told(27_667, original, 24)).toEqual({ id: 37, band: 1824, survives: 'robust' });
    expect(told(49_638, original, 24)).toMatchObject({ id: 37, survives: 'ordinary' });
  });

  it('reads back the bands it plans at 18 and 24 px base cells', () => {
    const data = Uint8Array.from({ length: 9_000 }, (_, i) => (i * 37 + (i >> 3)) & 0xff);
    for (const [moduleBase, on] of [[18, { width: 2400, rest: 2106 }], [24, { width: 3200, rest: 2808 }]] as const) {
      const planned = planShare(data.length, moduleBase, on)!;
      const picture = inComposition(encodePlannedGlyph(data, moduleBase, planned.plan));
      const read = readGlyph(picture.rgba, picture.width, picture.height).payload;
      expect(read && read.length === data.length && read.every((v, i) => v === data[i]), `base cell ${moduleBase}`).toBe(true);
    }
  });

  it('builds a share code for its page and opens it as the same map', async () => {
    const state = handEditedCase();
    const code = (await buildShareCode(exportable(state), null, META, 1600, page(1716)))!;
    expect(code.survives).toBe('robust');
    expect(code.height).toBe(code.plan.gridRows * MODULE_BASE);
    const picture = inComposition(code);
    const result = await importFromRaster(picture.rgba, picture.width, picture.height);
    expect(result.ok, result.ok ? '' : `${result.error.code}: ${result.error.message}`).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
  });
});
