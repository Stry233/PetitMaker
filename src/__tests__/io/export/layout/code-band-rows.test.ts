import { describe, expect, it } from 'vitest';
import { codeRowsOf, computeComposition, sharePageOf } from '../../../../io/export/layout/compose';
import { CURRENT_GRID_ROWS, GRID_COLS } from '../../../../io/share/glyph/geometry';
import type { ExportOptions } from '../../../../io/export/types';

const OPTIONS: ExportOptions = {
  title: 'Island', description: '', preset: 'share', showBadge: false, layerPreview: true, card3d: false, grid: true,
  annotations: true, footer: true, footerTemplate: '{date}', resolution: 'standard',
};
const layout = (codeRows?: number) => computeComposition(OPTIONS, 1.2, [], { layerCount: 3, codeRows });

describe('the share picture reserves the rows its code stands on', () => {
  it('lays a ribbon out as it always did', () => {
    expect(layout(CURRENT_GRID_ROWS)).toEqual(layout());
  });

  it('holds a taller code whole and moves what stands under it down by as much', () => {
    const ribbon = layout();
    const tall = layout(2 * CURRENT_GRID_ROWS);
    const grown = CURRENT_GRID_ROWS * (ribbon.codeBand!.w / GRID_COLS);
    expect(tall.codeBand).toEqual({ ...ribbon.codeBand!, h: ribbon.codeBand!.h + grown });
    expect(tall.map).toEqual(ribbon.map);
    expect(tall.footer!.y).toBe(ribbon.footer!.y + grown);
    expect(tall.brand.y).toBe(ribbon.brand.y + grown);
    expect(tall.height).toBe(ribbon.height + grown);
  });

  it('reads the rows of a built code from its raster at any module base', () => {
    expect(codeRowsOf({ width: GRID_COLS * 12, height: 52 * 12 })).toBe(52);
    expect(codeRowsOf({ width: GRID_COLS * 18, height: CURRENT_GRID_ROWS * 18 })).toBe(CURRENT_GRID_ROWS);
  });

  it('names the same page for the planner whichever code stands in it', () => {
    const page = sharePageOf(layout())!;
    expect(page.width).toBe(layout().width);
    expect(sharePageOf(layout(2 * CURRENT_GRID_ROWS))).toEqual(page);
    expect(sharePageOf(layout(100))).toEqual(page);
    // A picture that reserves no code has no page to plan for.
    expect(sharePageOf(computeComposition({ ...OPTIONS, preset: 'plain' }, 1.2, [], { layerCount: 3 }))).toBeNull();
  });
});
