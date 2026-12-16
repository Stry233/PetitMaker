/** Scanning the synthetic scenes of `ground-synthetic.ts` as the scan pipeline does, for the ground
 *  tests split across `ground.test.ts`, `ground-landmark.test.ts` and `ground-station.test.ts`. */
import { expect } from 'vitest';
import { CHUNK_SIZE } from '../../../../core/game/profile';
import { ANCHOR_LANDMARK } from '../../../_support/anchor';
import { readGround, type GroundReading } from '../../../../pipelines/planet-scan/ground/classify';
import { fitPalette } from '../../../../pipelines/planet-scan/ground/palette-fit';
import { localPalette, PaletteSampler, SEA } from '../../../../pipelines/planet-scan/ground/color';
import { EvidenceAccumulator, evidenceGrid, reduceDeviation, type CellEvidence } from '../../../../pipelines/planet-scan/ground/evidence';
import { detectLandmarks } from '../../../../pipelines/planet-scan/ground/landmark';
import type { FramePosition } from '../../../../pipelines/planet-scan/track/scan-solve';
import {
  islandScene, paintWorld, PLAZA_AT, scanPositions, testLattice, viewDeviation, viewTile, type CellRect, type Scene,
} from './ground-synthetic';

// A synthetic camera of 680 x 300 ground pixels a frame. The scenes' landmark ties (a deck narrower
// than its footprint, paving mostly in the grass's colour) are laid out for this tile; under the
// calibration's tile they resolve differently, so these tests pin the reading, not the camera.
export const { width: W, height: H } = { width: 680, height: 300 };

export interface Run {
  scene: Scene;
  ev: CellEvidence;
  reading: GroundReading;
}

/** Scans `scene` row by row; `keep` drops frame positions, as a partial scan would. With `jitter`
 *  frames fall at every sub-pixel phase, as a real camera's do, so an edge resolves within a pixel. */
export function scan(
  scene: Scene, keep: (p: FramePosition, all: readonly FramePosition[]) => boolean = () => true, blur?: number, jitter = false,
  recolour?: (rgb: readonly number[]) => number[],
): Run {
  const lattice = testLattice(37.3, 81.9);
  const world = paintWorld(scene, lattice, blur);
  const steps = scanPositions(world, W, H);
  const all = jitter ? steps.map((p, k) => ({ x: p.x + ((k * 0.618) % 1), y: p.y + ((k * 0.382) % 1) })) : steps;
  const positions = all.filter((p) => keep(p, all));
  const drawn = positions.map((p, k) => viewTile(world, p, { width: W, height: H }, k, (k % 5) / 4));
  const tiles = !recolour ? drawn : drawn.map((t) => {
    const data = new Uint8ClampedArray(t.data.length);
    for (let i = 0; i < data.length; i += 4) data.set([...recolour([t.data[i]!, t.data[i + 1]!, t.data[i + 2]!]), 255], i);
    return { ...t, data };
  });
  const sampler = new PaletteSampler(W, H);
  tiles.forEach((t, k) => sampler.push(t, positions[k]!));
  const palette = fitPalette(sampler);
  const grid = evidenceGrid(lattice, positions, W, H);
  expect(Math.abs(grid.cellX0 % CHUNK_SIZE)).toBe(0);
  expect(Math.abs(grid.cellY0 % CHUNK_SIZE)).toBe(0);
  const acc = new EvidenceAccumulator(grid, lattice, localPalette(palette.centres, palette.classes, sampler), W, H);
  tiles.forEach((t, k) => acc.addFrame(t, positions[k]!));
  for (const p of positions) acc.addDeviation(reduceDeviation(viewDeviation(world, p, W, H)), p, 12);
  const ev = acc.finish();
  return { scene, ev, reading: readGround(ev) };
}

/** The scene's ground at a grid cell. */
export function truth(run: Run, c: number, r: number): number {
  const { cellX0, cellY0 } = run.ev.grid;
  const x = cellX0 + c;
  const y = cellY0 + r;
  const { scene } = run;
  return x >= 0 && y >= 0 && x < scene.cols && y < scene.rows ? scene.ground[y * scene.cols + x]! : SEA;
}

/** The grid index of lattice cell (x, y) in a run. */
export const at = (run: Run, x: number, y: number) => (y - run.ev.grid.cellY0) * run.ev.grid.cols + x - run.ev.grid.cellX0;

/** The anchor landmark read from a run, if any. */
export const anchorOf = (run: Run) => detectLandmarks(run.ev, run.reading).find((l) => l.id === ANCHOR_LANDMARK.id);

/** Where a landmark at lattice cell (x, y) stands on a run's grid. */
export const onGrid = (run: Run, x: number, y: number) => ({ x: x - run.ev.grid.cellX0, y: y - run.ev.grid.cellY0 });

export const cellsOf = (r: CellRect) => Array.from({ length: r.w * r.h }, (_, k) => [r.x + (k % r.w), r.y + Math.floor(k / r.w)] as const);

/** The island scanned with the plaza at `PLAZA_AT`, and without one. */
export function islandScans(): { withPlaza: Run; withoutPlaza: Run } {
  return { withPlaza: scan(islandScene({ plaza: PLAZA_AT })), withoutPlaza: scan(islandScene()) };
}
