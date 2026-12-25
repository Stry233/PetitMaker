/** What a load's report says of itself: whether it changes the visitor's map, and whether a hand repair can do anything for it. */
import { describe, expect, it } from 'vitest';
import { changesMap, handRepairHelps, type CompatibilityReport, type RoadCutChange } from '../../../state/session/compatibility';
import { TerrainType, type PlacedObject } from '../../../core/model/types';

const NOTHING: CompatibilityReport = { landmarks: [], objects: [], terrain: [], cuts: [], plan: { moves: [] } };
const tree: PlacedObject = { id: 't', catalogId: 'tree-apple', position: { x: 4, y: 4 }, rotation: 0, elevation: 0 };
const taken = { object: tree, issue: 'covered' as const, shift: { x: 0, y: 0 } };
const block = { type: TerrainType.Mountain, elevation: 2 };
const givenBack = { x: 3, y: 3, before: block, after: null };
const laidUnderLandmark = { x: 3, y: 3, before: null, after: block };
const madeWhole: RoadCutChange = { id: 'r', x: 5, y: 5, before: ['square', 'fan', 'square', 'fan'] };

describe('a load\'s report', () => {
  it('changes the map where it took an object, changed terrain the map held or fitted a road cut, and not where it only laid the planet\'s ground', () => {
    expect(changesMap(NOTHING)).toBe(false);
    expect(changesMap({ ...NOTHING, terrain: [laidUnderLandmark] })).toBe(false);
    expect(changesMap({ ...NOTHING, objects: [taken] })).toBe(true);
    expect(changesMap({ ...NOTHING, terrain: [givenBack] })).toBe(true);
    expect(changesMap({ ...NOTHING, cuts: [madeWhole] })).toBe(true);
  });

  it('has something a hand repair can place only where it took an object off', () => {
    const cuts = [madeWhole];
    expect(handRepairHelps({ ...NOTHING, terrain: [givenBack] }), 'terrain given back').toBe(false);
    expect(handRepairHelps({ ...NOTHING, cuts }), 'a road tile made whole').toBe(false);
    expect(handRepairHelps({ ...NOTHING, terrain: [givenBack], cuts }), 'both').toBe(false);
    expect(handRepairHelps({ ...NOTHING, objects: [taken] }), 'an object taken off').toBe(true);
    expect(handRepairHelps({ ...NOTHING, objects: [taken], terrain: [givenBack], cuts }), 'a mix').toBe(true);
  });
});
