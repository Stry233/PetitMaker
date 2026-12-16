/**
 * Different road materials never connect: in the game two surfaces meet with a hairline of ground
 * between them, so for drawing sides, run endpoints and cut legality a neighbour of another material
 * is no neighbour at all.
 */
import { describe, it, expect } from 'vitest';
import {
  CANONICAL_ROAD_STATES, canonicalToActual, countRoadNeighbors, detectRoadConn,
} from '../../../../core/domain/edge-cut/road-cut-states';
import { validateCut } from '../../../../core/domain/edge-cut/cut-validator';
import { reconcileCuts } from '../../../../core/domain/edge-cut/cut-reconcile';
import { roadLookup } from '../../../../state/objects/object-index';
import { bumpObjectsVersion } from '../../../../core/model/grid-model';
import type { Corners, GridState, PlacedObject } from '../../../../core/model/types';
import { copyCorners } from '../../../../core/model/corners';
import { CellZone } from '../../../../core/game/zones';
import { makeState, makeExecutor, placeCmd, reconcileArgs } from '../../../_support/map-state';

function addRoad(state: GridState, catalogId: string, x: number, y: number, corners?: Corners): PlacedObject {
  const road: PlacedObject = {
    id: `r-${catalogId}-${x}-${y}`, catalogId, position: { x, y }, rotation: 0, elevation: 0,
    ...(corners ? { corners: copyCorners(corners) } : {}),
  };
  state.objects.set(road.id, road);
  bumpObjectsVersion(state, { added: [road] });
  return road;
}

describe('road connectivity is per material', () => {
  it('a different material is not a connection side', () => {
    const state = makeState(20, 20);
    const dirt = addRoad(state, 'path-overgrown-dirt', 5, 5);
    addRoad(state, 'path-cobblestone', 4, 5);   // foreign on the left
    addRoad(state, 'path-overgrown-dirt', 6, 5);    // own material on the right
    expect(detectRoadConn(roadLookup(state), dirt)).toBe('E');
  });

  it('a different material does not count as a neighbour', () => {
    const state = makeState(20, 20);
    const dirt = addRoad(state, 'path-overgrown-dirt', 5, 5);
    addRoad(state, 'path-cobblestone', 4, 5);
    addRoad(state, 'path-cobblestone', 6, 5);
    addRoad(state, 'path-cobblestone', 5, 4);
    expect(countRoadNeighbors(roadLookup(state), dirt)).toBe(0);
  });

  it('a cell walled in by foreign material is cuttable as an isolated cell', () => {
    const state = makeState(20, 20);
    const dirt = addRoad(state, 'path-overgrown-dirt', 5, 5);
    addRoad(state, 'path-cobblestone', 4, 5);
    addRoad(state, 'path-cobblestone', 6, 5);
    const conn = detectRoadConn(roadLookup(state), dirt);
    for (let s = 1; s < CANONICAL_ROAD_STATES.length; s++) {
      const actual = canonicalToActual([...CANONICAL_ROAD_STATES[s]!], conn);
      expect(validateCut(state, roadLookup(state), { x: 5, y: 5 }, 'road', actual), `state ${s}`).toBe(true);
    }
  });

  it('a trimmed endpoint keeps its cut when another material lands beside it — the reported repro', () => {
    const state = makeState(20, 20);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) state.cells[y]![x]!.zone = CellZone.Grass;
    const exec = makeExecutor(state);
    // A two-cell dirt run; the right cell is an endpoint wearing the BR-fan cut.
    exec.execute(placeCmd({ id: 'a', catalogId: 'path-overgrown-dirt', position: { x: 5, y: 5 }, rotation: 0, elevation: 0 }));
    exec.execute(placeCmd({
      id: 'b', catalogId: 'path-overgrown-dirt', position: { x: 6, y: 5 }, rotation: 0, elevation: 0,
      corners: copyCorners(CANONICAL_ROAD_STATES[1]!),
    }));
    // Another surface right beside the trimmed endpoint, then the stroke's reconcile pass.
    const start = exec.beginStroke();
    exec.execute(placeCmd({ id: 'c', catalogId: 'path-cobblestone', position: { x: 7, y: 5 }, rotation: 0, elevation: 0 }));
    expect(start.commit()).toEqual([]);
    expect(state.objects.get('b')?.corners, 'the cut survives the foreign neighbour')
      .toEqual(CANONICAL_ROAD_STATES[1]);
  });

  it('the same material landing beside a trimmed endpoint still squares it — a middle cell holds no cut', () => {
    const state = makeState(20, 20);
    addRoad(state, 'path-overgrown-dirt', 5, 5);
    const trimmed = addRoad(state, 'path-overgrown-dirt', 6, 5, copyCorners(CANONICAL_ROAD_STATES[1]!));
    addRoad(state, 'path-overgrown-dirt', 7, 5);
    const exec = makeExecutor(state);
    reconcileCuts([{ x: 7, y: 5 }], ...reconcileArgs(exec, state));
    expect(trimmed.corners?.every((c) => c === 'square') ?? true).toBe(true);
  });
});
