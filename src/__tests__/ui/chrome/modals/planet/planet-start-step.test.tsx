// @vitest-environment jsdom
/**
 * The start step's pictures: each the map its way would open, the planet from its original terrain
 * or from flat ground, and one choice between planets, so they share scale and centre: every one
 * receives the same fit box, the union of the destination's land from its original terrain and the
 * cells that do not fit.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { getMapTemplate } from '../../../../../config/maps';
import { createGridState } from '../../../../../core/model/template';
import { I18nProvider } from '../../../../../i18n/context';
import type { TransferPreview } from '../../../../../tools/generation/run/planet-preview';
import { planetBounds, picturedMap } from '../../../../../view/map2d/capture/planet-painter';
import { TerrainType, type GridState } from '../../../../../core/model/types';
import type { PlanetPreviewProps } from '../../../../../ui/chrome/modals/planet/PlanetPreview';

const seen: PlanetPreviewProps[] = [];
vi.mock('../../../../../ui/chrome/modals/planet/PlanetPreview', () => ({
  PlanetPreview: (props: PlanetPreviewProps) => { seen.push(props); return null; },
}));

const { PlanetStartStep } = await import('../../../../../ui/chrome/modals/planet/PlanetStartStep');

describe('the start step pictures', () => {
  it('gives every preview one fit, the box the painter gives the destination with the dropped cells', () => {
    const target = getMapTemplate('tafa');
    const dropped = [{ x: -30, y: -20, grid: 'terrain' as const }, { x: target.width + 10, y: target.height + 5, grid: 'object' as const }];
    const preview: TransferPreview = {
      state: createGridState(target), dropped, moved: { cells: 0, objects: 0 }, droppedCounts: { cells: 2, objects: 0 },
    };
    seen.length = 0;
    render(<I18nProvider>
      <PlanetStartStep target={target} offered={['original', 'flat', 'carry']} preview={preview} start="carry" onStart={() => {}} hasBuild labelledBy="x" />
    </I18nProvider>);
    // Every picture drawn, whichever render drew it, frames the same box.
    const fits = seen.map((p) => p.fit);
    expect(fits.length).toBeGreaterThanOrEqual(3);
    for (const fit of fits) expect(fit).toEqual(planetBounds({ template: target, start: 'original', dropped }));
    cleanup();
  });

  it('draw the original start from the planet\'s own terrain and the flat start without it', () => {
    const target = getMapTemplate('tafa');
    seen.length = 0;
    render(<I18nProvider>
      <PlanetStartStep target={target} offered={['original', 'flat']} preview={null} start="original" onStart={() => {}} hasBuild={false} labelledBy="x" />
    </I18nProvider>);
    expect(new Set(seen.map((p) => p.start))).toEqual(new Set(['original', 'flat']));
    expect(seen.every((p) => !p.state && !p.pending)).toBe(true);
    const water = (state: GridState) => state.cells.flat().filter((c) => c.terrain?.type === TerrainType.Water).length;
    expect(water(picturedMap({ template: target, start: 'original' }))).toBe(755);
    expect(water(picturedMap({ template: target, start: 'flat' }))).toBe(0);
    cleanup();
  });
});
