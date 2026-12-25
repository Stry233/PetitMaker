import { describe, it, expect } from 'vitest';
import {
  CANONICAL_ROAD_STATES, canonicalToActual, classifyRoadKind, detectRoadConn,
} from '../../../../core/domain/edge-cut/road-cut-states';
import { validateCut } from '../../../../core/domain/edge-cut/cut-validator';
import { type Corners, type PlacedObject } from '../../../../core/model/types';
import { makeState } from '../../../_support/map-state';
import { roadLookup } from '../../../../state/objects/object-index';

describe('classifyRoadKind', () => {
  it('classifies fan-bearing states as round', () => {
    expect(classifyRoadKind(['square', 'square', 'square', 'fan'])).toBe('round');
    expect(classifyRoadKind(['square', 'fan', 'square', 'fan'])).toBe('round');
  });

  it('classifies triangle-bearing states as direct', () => {
    expect(classifyRoadKind(['tri-SE', 'tri-SE', 'square', 'square'])).toBe('direct');
    expect(classifyRoadKind(['square', 'square', 'tri-NE', 'tri-NE'])).toBe('direct');
  });

  it('classifies square/undefined as null', () => {
    expect(classifyRoadKind(['square', 'square', 'square', 'square'])).toBeNull();
    expect(classifyRoadKind(undefined)).toBeNull();
  });
});

describe('road cut legality by connections (validateCut)', () => {
  // A bend accepts both cut styles; an end accepts only a single round.
  const PAIRS: [number, number][] = [[1, 4], [2, 3]];
  const DIRS: Record<string, [number, number]> = { L: [-1, 0], R: [1, 0], T: [0, -1], B: [0, 1] };

  function addRoad(state: any, x: number, y: number, corners?: Corners): PlacedObject {
    const road: PlacedObject = {
      id: `r-${x}-${y}`, catalogId: 'path-overgrown-dirt',
      position: { x, y }, rotation: 0, elevation: 0,
      ...(corners ? { corners } : {}),
    } as PlacedObject;
    state.objects.set(road.id, road);
    return road;
  }

  function legalStates(state: any, road: PlacedObject): number[] {
    const conn = detectRoadConn(roadLookup(state), road);
    const out: number[] = [];
    for (let s = 1; s < CANONICAL_ROAD_STATES.length; s++) {
      const actual = canonicalToActual([...CANONICAL_ROAD_STATES[s]!], conn);
      if (validateCut(state, roadLookup(state), { x: road.position.x, y: road.position.y }, 'road', actual)) out.push(s);
    }
    return out;
  }

  it('fan-legal implies same-direction-triangle-legal at a bend', () => {
    const keys = ['L', 'R', 'T', 'B'];
    for (let m = 1; m < 16; m++) {
      const combo = keys.filter((_, i) => m & (1 << i));
      if (combo.length !== 2) continue;
      const state = makeState(12, 12);
      const road = addRoad(state, 5, 5);
      for (const d of combo) addRoad(state, 5 + DIRS[d]![0], 5 + DIRS[d]![1]);
      const legal = legalStates(state, road);
      for (const [fan, tri] of PAIRS) {
        if (legal.includes(fan)) {
          expect(legal, `config ${combo.join('+')}: fan ${fan} legal but its triangle ${tri} refused`).toContain(tri);
        }
      }
    }
  });

  it('an endpoint refuses straight cuts and wedges, including beside legacy cuts', () => {
    for (const d of ['L', 'R', 'T', 'B']) {
      for (let ns = 1; ns < CANONICAL_ROAD_STATES.length; ns++) {
        const state = makeState(12, 12);
        const road = addRoad(state, 5, 5);
        addRoad(state, 5 + DIRS[d]![0], 5 + DIRS[d]![1], [...CANONICAL_ROAD_STATES[ns]!]);
        expect(legalStates(state, road).every((n) => n === 1 || n === 2)).toBe(true);
      }
    }
  });

  it('no deadlock: a road below a state-4-trimmed end-cap still validates raw and keeps a legal cut', () => {
    // The neighbour's canonical tokens are transformed before its shared edge is classified.
    const state = makeState(12, 12);
    const road = addRoad(state, 5, 5);
    addRoad(state, 5, 4, [...CANONICAL_ROAD_STATES[4]!]); // end-cap above, trimmed to the / diagonal
    expect(validateCut(state, roadLookup(state), { x: 5, y: 5 }, 'road', ['square', 'square', 'square', 'square']), 'raw must stay legal').toBe(true);
    expect(legalStates(state, road).length, 'at least one cut state cycles').toBeGreaterThan(0);
  });
});
