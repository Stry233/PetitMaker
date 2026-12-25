/**
 * A map file holding road shapes the editor no longer makes opens with those tiles whole, and with
 * the shapes it still makes as they were. The fixture was written by the last build that made every
 * shape (`fixtures/saves/road-cuts-retired.json`): tiles of `path-tilled-soil` and, in the last two rows,
 * of `path-pink-board`, a surface that takes no cut.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSave } from '../../../io/save/parse';
import { loadParsedSave } from '../../../io/save/open-save';
import { serialize } from '../../../io/save/json-codec';
import { roadLookup } from '../../../state/objects/object-index';
import { roadCellShape, roadCutOnMap, roadShapeAllowed } from '../../../core/domain/edge-cut/road-cut-states';
import { CORNER_POS } from '../../../core/model/corners';
import type { GridState } from '../../../core/model/types';

const FILE = readFileSync('src/__tests__/fixtures/saves/road-cuts-retired.json', 'utf8');

/** Each cut tile of the file: its cell, what it is, and the cut it shows once opened. */
const TILES: readonly (readonly [number, number, string, string])[] = [
  [102, 70, 'a lone tile cut round', 'whole'],
  [106, 70, 'a lone tile cut straight', 'whole'],
  [110, 70, 'a lone tile with both far corners cut', 'whole'],
  [103, 74, 'an end tile cut straight', 'whole'],
  [107, 74, 'an end tile with both far corners cut', 'whole'],
  [111, 74, 'an end tile with its far right corner round', 'BR round'],
  [102, 79, 'a corner tile cut round', 'BL round'],
  [106, 79, 'a corner tile cut straight', 'BL direct'],
  [110, 79, 'a checker corner tile cut round', 'whole'],
  [103, 82, 'a checker end tile cut round', 'whole'],
];

const open = (text: string) => loadParsedSave(parseSave(JSON.parse(text)));

function shown(state: GridState, x: number, y: number): string {
  const roads = roadLookup(state);
  const shape = roadCellShape(roads, roads(x, y)!);
  const cut = roadCutOnMap(shape.state, shape.conn);
  return cut ? `${CORNER_POS[cut.corner]} ${cut.kind}` : 'whole';
}

describe('a map file with retired road shapes', () => {
  it('opens with each retired shape stored whole and each shape still made as it was', () => {
    const { state, cleared, historyHolds } = open(FILE);
    for (const [x, y, what, cut] of TILES) {
      expect(shown(state, x, y), what).toBe(cut);
      const stored = roadLookup(state)(x, y)!.corners;
      if (cut === 'whole') expect(stored, `${what}: stored`).toBeUndefined();
      else expect(stored, `${what}: stored`).toBeDefined();
    }
    const roads = roadLookup(state);
    expect([...state.objects.values()].filter((o) => roads(o.position.x, o.position.y) === o && !roadShapeAllowed(roads, o, o.corners))).toEqual([]);
    expect(cleared.cuts, 'the seven retired tiles').toBe(7);
    expect(cleared.objects + cleared.cells, 'nothing is taken off the map').toBe(0);
    // The load reports the repair: each tile it made whole, where it stands and the corners the file held.
    const retired = TILES.filter(([, , , cut]) => cut === 'whole');
    expect(cleared.report?.cuts.map((c) => `${c.x},${c.y}`).sort()).toEqual(retired.map(([x, y]) => `${x},${y}`).sort());
    expect(cleared.report?.cuts.every((c) => c.before.some((corner) => corner !== 'square'))).toBe(true);
    expect([cleared.report?.objects, cleared.report?.terrain, cleared.report?.plan.moves]).toEqual([[], [], []]);
    expect(historyHolds, 'an undo history would bring the retired shapes back').toBe(false);
  });

  it('saved again, opens as it now stands with nothing left to repair', () => {
    const first = open(FILE);
    const again = open(serialize(first.state));
    expect(again.cleared.cuts).toBe(0);
    expect(again.cleared.report, 'a map with no retired shape reports nothing').toBeUndefined();
    expect(again.historyHolds).toBe(true);
    for (const [x, y, what, cut] of TILES) expect(shown(again.state, x, y), what).toBe(cut);
  });
});
