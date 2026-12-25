import { describe, expect, it } from 'vitest';
import type { GridState, MapTemplate, PlacedObject } from '../../core/model/types';
import { CellZone, isGrassZone, isRimZone } from '../../core/game/zones';
import { getMapTemplate } from '../../config/maps';
import { createGridState } from '../../core/model/planet/template';
import { zoneRestrictionRule } from '../../rules/ground/zone-restriction';
import { serialize } from '../../io/save/json-codec';
import { openSave } from '../../io/save/open-save';
import { decodeMapPayload, encodeMapPayload } from '../../io/share/codec/payload';
import { makeExecutor, makeState, placeCmd, setZone } from '../_support/map-state';
import { ANCHOR_LANDMARK } from '../_support/anchor';
import { planetLandmarkObject } from '../../core/model/planet/landmarks';

/** One cell, takes half steps, stands on grass or wholly on sand, never across the two. */
const HALF_STEP = 'decoration-wildgrass';
/** One cell, whole cells only, grass only. */
const WHOLE_CELL = 'flower-rose';

const at = (catalogId: string, x: number, y: number, id = 'probe'): PlacedObject =>
  ({ id, catalogId, position: { x, y }, rotation: 0, elevation: 0 });

const zoneVerdict = (state: GridState, obj: PlacedObject): string[] =>
  [...new Set(zoneRestrictionRule.validate(placeCmd(obj), state).map((e) => e.message))];

/** Whether a grass cell touches the corner (vx, vy), the point four cells share. */
function cornerOnGrass(t: MapTemplate, vx: number, vy: number): boolean {
  for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const) {
    const z = t.zones[vy + dy]?.[vx + dx];
    if (z !== undefined && isGrassZone(z)) return true;
  }
  return false;
}

/** A grass cell on a straight shore whose neighbour `(dx, dy)` away is rim, with the same either side of it. */
function straightShore(t: MapTemplate, dx: number, dy: number, from = 0): { x: number; y: number } {
  let seen = 0;
  for (let y = 2; y < t.height - 2; y++) for (let x = 2; x < t.width - 2; x++) {
    const holds = [-1, 0, 1].every((k) => {
      const gx = x + k * Math.abs(dy), gy = y + k * Math.abs(dx);
      return isGrassZone(t.zones[gy]![gx]!) && isGrassZone(t.zones[gy - dy]![gx - dx]!) && isRimZone(t.zones[gy + dy]![gx + dx]!);
    });
    if (holds && seen++ >= from) return { x, y };
  }
  throw new Error('no straight shore');
}

describe.each(['tafa', 'hexia'])('V-ZONE-01 at the shore of %s: the ground reaches half a cell past the last grass cell', (planet) => {
  const template = getMapTemplate(planet);
  const state = createGridState(template);
  const executor = makeExecutor(state);
  const verdict = (obj: PlacedObject): string[] => [...new Set(executor.validatePre(placeCmd(obj)).map((e) => e.message))];

  const sides = [
    { side: 'south', dx: 0, dy: 1 }, { side: 'north', dx: 0, dy: -1 }, { side: 'east', dx: 1, dy: 0 }, { side: 'west', dx: -1, dy: 0 },
  ];
  it.each(sides)('on a straight $side shore a half-step item stands half a cell out, and no further', ({ dx, dy }) => {
    // The fortieth such cell lies clear of the planet's corners and of what stands on a new planet.
    const { x, y } = straightShore(template, dx, dy, 40);
    expect(verdict(at(HALF_STEP, x, y))).toEqual([]);
    expect(verdict(at(HALF_STEP, x + dx / 2, y + dy / 2))).toEqual([]);
    expect(verdict(at(HALF_STEP, x + dx, y + dy))).toEqual(['error.zone_restricted']);
    expect(verdict(at(WHOLE_CELL, x, y))).toEqual([]);
    expect(verdict(at(WHOLE_CELL, x + dx, y + dy))).toEqual(['error.zone_restricted']);
  });

  it('all the way round, a half-step item stands on every corner of a rim cell that grass touches, and on no other', () => {
    let on = 0, off = 0;
    for (let y = 0; y < template.height; y++) for (let x = 0; x < template.width; x++) {
      if (!isRimZone(template.zones[y]![x]!)) continue;
      // Nothing stands on the rim cell itself.
      expect(zoneVerdict(state, at(HALF_STEP, x, y)), `the rim cell ${x},${y}`).toEqual(['error.zone_restricted']);
      expect(zoneVerdict(state, at(WHOLE_CELL, x, y)), `the rim cell ${x},${y}`).toEqual(['error.zone_restricted']);
      for (const [cx, cy] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const) {
        // An item centred on the corner covers the quarter of each of the four cells round it.
        const got = zoneVerdict(state, at(HALF_STEP, cx - 0.5, cy - 0.5));
        if (cornerOnGrass(template, cx, cy)) { on++; expect(got, `the corner ${cx},${cy}`).toEqual([]); }
        else { off++; expect(got, `the corner ${cx},${cy}`).toEqual(['error.zone_restricted']); }
      }
    }
    expect(on).toBeGreaterThan(1000);
    expect(off).toBeGreaterThan(1000);
  });

  it('an item on that half comes back where it stood from a map file and from a share code', async () => {
    for (const { dx, dy } of sides) {
      const { x, y } = straightShore(template, dx, dy, 40);
      const map = createGridState(template);
      const placed = at(HALF_STEP, x + dx / 2, y + dy / 2, 'kept');
      expect(makeExecutor(map).execute(placeCmd(placed)).success).toBe(true);
      const stands = (s: { objects: Iterable<{ catalogId: string; position?: { x: number; y: number }; x?: number; y?: number }> }): boolean =>
        [...s.objects].some((o) => o.catalogId === HALF_STEP && (o.position?.x ?? o.x) === placed.position.x && (o.position?.y ?? o.y) === placed.position.y);
      expect(stands({ objects: openSave(serialize(map), template).objects.values() })).toBe(true);
      const decoded = await decodeMapPayload(await encodeMapPayload(map, null, { appVersion: 'shore-half', saveVersion: 1 }));
      expect(stands(decoded.canonical)).toBe(true);
    }
  });
});

describe('V-ZONE-01: a rim cell that grass touches at all four corners', () => {
  it('takes nothing, as a gap one cell wide between two stretches of grass', () => {
    const state = makeState(12, 12);
    for (let y = 0; y < 12; y++) setZone(state, 6, y, CellZone.Boundary);
    expect(zoneVerdict(state, at(HALF_STEP, 5, 4))).toEqual([]);
    expect(zoneVerdict(state, at(HALF_STEP, 5.5, 4))).toEqual(['error.zone_restricted']);
    expect(zoneVerdict(state, at(HALF_STEP, 6, 4))).toEqual(['error.zone_restricted']);
    expect(zoneVerdict(state, at(HALF_STEP, 6.5, 4))).toEqual(['error.zone_restricted']);
  });
});

describe("V-ZONE-01: a planet's own building at the shore", () => {
  it('is read cell by cell, as its planet is stored, and never reaches the grass half of the rim', () => {
    const state = makeState(60, 60);
    for (let y = 0; y < 60; y++) {
      setZone(state, 9, y, CellZone.Boundary);
      for (let x = 0; x < 9; x++) setZone(state, x, y, CellZone.Void);
    }
    const building = (x: number): PlacedObject => planetLandmarkObject(ANCHOR_LANDMARK, { x, y: 20 }, 0);
    expect(zoneVerdict(state, building(10))).toEqual([]);
    expect(zoneVerdict(state, building(9.5))).toEqual(['error.zone_restricted']);
    expect(zoneVerdict(state, at(HALF_STEP, 9.5, 20))).toEqual([]);
  });
});
