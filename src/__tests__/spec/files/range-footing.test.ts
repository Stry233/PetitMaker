/** A range cut through a high mountain, a raised pond or a waterfall opens legal, standing on the least base outside it. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { partialMap } from '../../../io/export/partial-map';
import type { MapFrame } from '../../../core/grid/map-chunks';
import type { GridState } from '../../../core/model/types';
import { createDefaultRegistry } from '../../../rules';
import { isLegalMap } from '../../../rules/legality';
import { TerrainType, rect, world, type SpecWorld } from '../_world';
import { importCode, shareCode } from './_files';

const height = (state: GridState, x: number, y: number) => state.cells[y]?.[x]?.terrain?.elevation ?? 0;
const inside = (f: MapFrame, x: number, y: number) => x >= f.x && x < f.x + f.width && y >= f.y && y < f.y + f.height;

/** A stepped mountain six layers high, 24 cells across. */
function steppedMountain(): { w: SpecWorld; at: { x: number; y: number } } {
  const w = world();
  const at = w.openGround(24, 24);
  for (let level = 1; level <= 6; level++) {
    const inset = (level - 1) * 2;
    if (!w.stroke(rect({ x: at.x + inset, y: at.y + inset }, 24 - 2 * inset, 24 - 2 * inset), TerrainType.Mountain, level).ok) throw new Error(`layer ${level} was refused`);
  }
  return { w, at };
}

/** What a range map must hold: every cell inside as the map has it, and outside nothing higher than the map has there. */
function holdsRangeOnBase(live: GridState, part: GridState, frame: MapFrame): { raised: number } {
  let raised = 0;
  for (let y = 0; y < live.cells.length; y++) {
    for (let x = 0; x < live.cells[0]!.length; x++) {
      if (inside(frame, x, y)) expect(part.cells[y]![x]!.terrain).toEqual(live.cells[y]![x]!.terrain);
      else if (part.cells[y]![x]!.terrain?.type === TerrainType.Mountain && height(part, x, y) > 1) {
        raised++;
        expect(height(part, x, y)).toBeLessThanOrEqual(height(live, x, y));
      }
    }
  }
  return { raised };
}

describe('range map footing', () => {
  spec('FILE-46', 'a range cut through a high mountain keeps the mountain whole on the least base outside it and opens with nothing to repair', async () => {
    const { w, at } = steppedMountain();
    const frame = { x: at.x + 12, y: at.y - 4, width: 32, height: 32 };
    const part = partialMap(w.state, frame);
    expect(isLegalMap(part, createDefaultRegistry())).toBe(true);
    expect(holdsRangeOnBase(w.state, part, frame).raised).toBeGreaterThan(0);
    const opened = await importCode(await shareCode(part));
    if (!opened.ok || opened.kind !== 'map') throw new Error('the code did not open as a map');
    expect(isLegalMap(opened.state, createDefaultRegistry())).toBe(true);
  });

  spec('FILE-46', 'a range cut through a raised pond keeps its water, held at the cut outside it', () => {
    const w = world();
    const at = w.openGround(20, 20);
    if (!w.stroke(rect(at, 20, 20), TerrainType.Mountain, 1).ok) throw new Error('the plateau was refused');
    if (!w.stroke(rect({ x: at.x + 2, y: at.y + 2 }, 16, 16), TerrainType.Mountain, 2).ok) throw new Error('the upper plateau was refused');
    if (!w.stroke(rect({ x: at.x + 6, y: at.y + 6 }, 8, 8), TerrainType.Water, 2).ok) throw new Error('the pond was refused');
    // The range's corner stands in the pond, so its water meets the cut on two sides.
    const frame = { x: at.x + 10, y: at.y + 10, width: 30, height: 30 };
    const part = partialMap(w.state, frame);
    expect(isLegalMap(part, createDefaultRegistry())).toBe(true);
    holdsRangeOnBase(w.state, part, frame);
    expect(part.cells[at.y + 10]![at.x + 10]!.terrain).toMatchObject({ type: TerrainType.Water, elevation: 2 });
  });

  spec('FILE-46', 'a range cut through a waterfall keeps the fall, the row below it even outside the range', () => {
    const w = world();
    const at = w.openGround(20, 20);
    if (!w.stroke(rect(at, 20, 20), TerrainType.Mountain, 1).ok) throw new Error('the plateau was refused');
    if (!w.stroke(rect({ x: at.x + 2, y: at.y + 2 }, 16, 16), TerrainType.Mountain, 2).ok) throw new Error('the upper plateau was refused');
    // The water reaches the upper plateau's north edge and falls one layer onto the plateau below.
    if (!w.stroke(rect({ x: at.x + 6, y: at.y + 2 }, 8, 6), TerrainType.Water, 2).ok) throw new Error('the waterfall was refused');
    expect(isLegalMap(w.state, createDefaultRegistry())).toBe(true);
    // The range's west edge runs down the middle of the fall.
    const frame = { x: at.x + 10, y: at.y - 4, width: 30, height: 30 };
    const part = partialMap(w.state, frame);
    expect(isLegalMap(part, createDefaultRegistry())).toBe(true);
    holdsRangeOnBase(w.state, part, frame);
    expect(part.cells[at.y + 2]![at.x + 10]!.terrain).toMatchObject({ type: TerrainType.Water, elevation: 2 });
  });
});
