/** Where a synthetic scan reads the anchor landmark (`_ground-scan.ts`). */
import { describe, expect, it } from 'vitest';
import { ANCHOR_LANDMARK } from '../../../_support/anchor';
import { COLOURS, islandScene, PLAZA_AT } from './ground-synthetic';
import { anchorOf, islandScans, onGrid, scan } from './_ground-scan';

const { withPlaza, withoutPlaza } = islandScans();

describe('the landmark', () => {
  it('is read where its paving lies, by its outline since its structure is not recorded', () => {
    const p = anchorOf(withPlaza);
    expect(ANCHOR_LANDMARK.structure).toBeUndefined();
    expect(p).toMatchObject({ ...onGrid(withPlaza, PLAZA_AT.x, PLAZA_AT.y), placedBy: 'outline' });
    expect(p!.confidence).toBeGreaterThan(0.5);
  });

  it.each([[58, 30], [56.5, 40.5], [41.5, 30]])('moves with its paving, at (%s, %s) too', (x, y) => {
    const run = scan(islandScene({ plaza: { ...PLAZA_AT, x, y } }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, x, y));
  });

  it('takes in the building at its back where the paving covers only its front', () => {
    const { x, y, w, h } = PLAZA_AT;
    const run = scan(islandScene({ plaza: { x, y: y + 7, w, h: h - 7 }, builds: [{ x: x + 4, y, w: w - 8, h: 6 }] }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, x, y));
  });

  it('is read where the votes read its paving mostly as grass', () => {
    // A third of the paving in the paving's colour, the rest in the grass's.
    const run = scan(islandScene({ plaza: PLAZA_AT, pavingStripes: [COLOURS.grass, COLOURS.grass, COLOURS.paving] }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, PLAZA_AT.x, PLAZA_AT.y));
  });

  it('is read where a build touches its paving', () => {
    const run = scan(islandScene({ plaza: PLAZA_AT, builds: [{ x: PLAZA_AT.x + PLAZA_AT.w, y: 40, w: 3, h: 4 }] }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, PLAZA_AT.x, PLAZA_AT.y));
  });

  it('is not read on a planet without one', () => {
    expect(anchorOf(withoutPlaza)).toBeUndefined();
  });

  it('is read at its footprint where a roof in the grass\'s colour covers its back', () => {
    const { x, y, w, h } = PLAZA_AT;
    const run = scan(islandScene({ plaza: { x, y: y + 7, w, h: h - 7 }, roofs: [{ x: x + 4, y, w: w - 8, h: 7 }] }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, x, y));
  });

  it('is read centred on a paving smaller than its footprint', () => {
    const { x, y, w, h } = PLAZA_AT;
    const run = scan(islandScene({ plaza: { x: x + 2, y: y + 2, w: w - 4, h: h - 4 } }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, x, y));
  });

  it('is not pulled by roads along its sides', () => {
    // Roads touch its west and south sides and pass a cell from its north and east ones.
    const { x, y, w, h } = PLAZA_AT;
    const roads = [
      { x: x - 2, y: y - 3, w: 2, h: h + 5 }, { x: x - 2, y: y - 3, w: w + 5, h: 2 },
      { x: x + w + 1, y: y - 3, w: 2, h: h + 5 }, { x: x - 2, y: y + h, w: w + 5, h: 2 },
    ];
    const run = scan(islandScene({ plaza: PLAZA_AT, roads }));
    expect(anchorOf(run)).toMatchObject(onGrid(run, x, y));
  });

  it('is not read on a road network over grass without one', () => {
    const roads = [
      ...[34, 46, 58].map((y) => ({ x: 30, y, w: 52, h: 2 })),
      ...[36, 50, 64].map((x) => ({ x, y: 24, w: 2, h: 48 })),
    ];
    expect(anchorOf(scan(islandScene({ roads })))).toBeUndefined();
  });
});
