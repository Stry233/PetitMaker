import { describe, expect, it } from 'vitest';
import type { GridState, PlacedObject } from '../../core/model/types';
import { CellZone, isGrassZone, isRimZone, isSandZone } from '../../core/game/zones';
import { getMapTemplate } from '../../config/maps';
import { createGridState } from '../../core/model/planet/template';
import { zoneRestrictionRule } from '../../rules/ground/zone-restriction';
import { makeExecutor, makeState, placeCmd, setZone } from '../_support/map-state';

/** Furniture and small ornaments that may stand across grass and sand. */
const CHAIR = 'furniture-bazaar-chair';
const CUP = 'decoration-gray-coffee-cup';
const BENCH = 'furniture-ginkgo-leaf-bench';
/** A rug, which the game keeps off the beach, and a tree and a house, which keep their own ground. */
const RUG = 'decoration-daisy-rug';
const TREE = 'tree-apple';
const HOUSE = 'building-bamboo-cabin';

const at = (catalogId: string, x: number, y: number, id = 'probe'): PlacedObject =>
  ({ id, catalogId, position: { x, y }, rotation: 0, elevation: 0 });

/**
 * Grass west of x 6, the shore rim on x 6, then sand to x 15 on rows 0 to 9 and sea on rows 10 to 19,
 * as a built-in planet's shore runs; on rows 0 to 9 a strip of sand meets grass directly at x 16, as
 * the planet editor can shape it.
 */
function shore(): GridState {
  const state = makeState(24, 20);
  for (let y = 0; y < 20; y++) {
    setZone(state, 6, y, CellZone.Boundary);
    for (let x = 7; x < 16; x++) setZone(state, x, y, y < 10 ? CellZone.Beach : CellZone.Void);
    if (y < 10) for (let x = 16; x < 18; x++) setZone(state, x, y, CellZone.Beach);
  }
  return state;
}

describe('V-ZONE-01: furniture and small ornaments stand on the whole beach', () => {
  const state = shore();
  const verdict = (obj: PlacedObject): string[] => [...new Set(makeExecutor(state).validatePre(placeCmd(obj)).map((e) => e.message))];

  it('a chair and a cup stand on open sand', () => {
    expect(verdict(at(CHAIR, 10, 4))).toEqual([]);
    expect(verdict(at(CUP, 10.5, 4.5))).toEqual([]);
  });

  it('a chair stands on every part of a rim cell between grass and sand', () => {
    expect(verdict(at(CHAIR, 6, 4))).toEqual([]);
    expect(verdict(at(CHAIR, 6.5, 4))).toEqual([]);
    expect(verdict(at(CUP, 6.5, 4.5))).toEqual([]);
  });

  it('a footprint crosses from grass over the rim to sand', () => {
    expect(verdict(at(BENCH, 5, 4))).toEqual([]);
    expect(verdict(at(BENCH, 5.5, 4))).toEqual([]);
    expect(verdict(at(BENCH, 6, 4))).toEqual([]);
    // Where grass meets sand with no rim between them.
    expect(verdict(at(BENCH, 17, 4))).toEqual([]);
    expect(verdict(at(BENCH, 17.5, 4))).toEqual([]);
  });

  it('stops where the ground meets the sea', () => {
    // The rim cell over sea keeps only its half against the grass.
    expect(verdict(at(CHAIR, 5.5, 14))).toEqual([]);
    expect(verdict(at(CHAIR, 6, 14))).toEqual(['error.zone_restricted']);
    expect(verdict(at(CHAIR, 6.5, 14))).toEqual(['error.zone_restricted']);
    expect(verdict(at(BENCH, 5, 14))).toEqual(['error.zone_restricted']);
    expect(verdict(at(CHAIR, 10, 14))).toEqual(['error.zone_restricted']);
    // A footprint reaching from sand into the sea.
    expect(verdict(at(CHAIR, 10, 9.5))).toEqual(['error.zone_restricted']);
    // Of the rim cell where the sand ends, the quarter whose corner only the sea touches.
    expect(verdict(at(CHAIR, 6.5, 9))).toEqual([]);
    expect(verdict(at(CHAIR, 6.5, 10.5))).toEqual(['error.zone_restricted']);
  });

  it('a rug, a tree and a house keep their own ground', () => {
    expect(verdict(at(RUG, 6, 4))).toEqual(['error.zone_restricted']);
    expect(verdict(at(RUG, 16, 2))).toEqual(['error.across_zone_boundary']);
    expect(verdict(at(TREE, 10, 4))).toEqual(['error.zone_restricted']);
    expect(verdict(at(TREE, 6, 4))).toEqual(['error.zone_restricted']);
    expect(verdict(at(HOUSE, 6, 2))).toEqual(['error.zone_restricted']);
  });
});

describe('V-ZONE-01 at the west shore of Tafa, where a designer compared the game', () => {
  it('a chair stands on the rim beyond the grass tongue, on both halves, and across to the sand', () => {
    const template = getMapTemplate('tafa');
    const state = createGridState(template);
    const verdict = (obj: PlacedObject): string[] => [...new Set(makeExecutor(state).validatePre(placeCmd(obj)).map((e) => e.message))];
    for (let y = 91; y <= 96; y++) expect(isRimZone(template.zones[y]![12]!), `the rim cell 12,${y}`).toBe(true);
    expect(verdict(at(CHAIR, 12.5, 93))).toEqual([]);
    expect(verdict(at(CHAIR, 12, 93))).toEqual([]);
    expect(verdict(at(CHAIR, 11.5, 93))).toEqual([]);
    expect(verdict(at(BENCH, 11, 94))).toEqual([]);
  });
});

describe.each(['tafa', 'hexia'])('V-ZONE-01 all round the shore of %s', (planet) => {
  it('a chair centred on a corner of a rim cell stands where grass or sand touches the corner and no sea cell does', () => {
    const template = getMapTemplate(planet);
    const state = createGridState(template);
    const zoneVerdict = (obj: PlacedObject): string[] => [...new Set(zoneRestrictionRule.validate(placeCmd(obj), state).map((e) => e.message))];
    let on = 0, off = 0;
    for (let y = 0; y < template.height; y++) for (let x = 0; x < template.width; x++) {
      if (!isRimZone(template.zones[y]![x]!)) continue;
      for (const [cx, cy] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const) {
        // The chair covers the quarter of each of the four cells round the corner, each taking the corner's ground.
        const round = [[-1, -1], [0, -1], [-1, 0], [0, 0]].map(([dx, dy]) => template.zones[cy + dy!]?.[cx + dx!]);
        const land = (z: CellZone | undefined) => z !== undefined && (isGrassZone(z) || isSandZone(z));
        const stands = round.every((z) => land(z) || (z !== undefined && isRimZone(z))) && round.some(land);
        const got = zoneVerdict(at(CHAIR, cx - 0.5, cy - 0.5));
        if (stands) { on++; expect(got, `the corner ${cx},${cy}`).toEqual([]); }
        else { off++; expect(got, `the corner ${cx},${cy}`).toEqual(['error.zone_restricted']); }
      }
    }
    expect(on).toBeGreaterThan(1000);
  });
});
