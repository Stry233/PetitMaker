/** The cuts a road tile may hold by its neighbours, and how a tile that holds another reads. */
import { describe, it, expect } from 'vitest';
import {
  roadCellShape, roadCornersHeld, roadCuts, roadCutOnMap, roadShapeAllowed, roadStateCorners,
} from '../../../../core/domain/edge-cut/road-cut-states';
import { bumpObjectsVersion } from '../../../../core/model/grid-model';
import type { Corners, GridState, PlacedObject } from '../../../../core/model/types';
import { CORNER_POS } from '../../../../core/model/corners';
import { makeState } from '../../../_support/map-state';
import { roadLookup } from '../../../../state/objects/object-index';

const ROAD = 'path-overgrown-dirt';
const SIDE = { W: [-1, 0], N: [0, -1], E: [1, 0], S: [0, 1] } as const;
type Join = keyof typeof SIDE;

function addRoad(state: GridState, x: number, y: number, corners?: Corners, catalogId = ROAD): PlacedObject {
  const road: PlacedObject = { id: `r-${catalogId}-${x}-${y}`, catalogId, position: { x, y }, rotation: 0, elevation: 0, ...(corners ? { corners } : {}) };
  state.objects.set(road.id, road);
  bumpObjectsVersion(state, { added: [road] });
  return road;
}

/** A tile at (5,5) joined on `joins`, and the cuts it may hold as `corner kind`, in press order. */
function cutsOf(joins: readonly Join[], corners?: Corners): { state: GridState; road: PlacedObject; cuts: string[] } {
  const state = makeState(12, 12);
  const road = addRoad(state, 5, 5, corners);
  for (const j of joins) addRoad(state, 5 + SIDE[j][0], 5 + SIDE[j][1]);
  const roads = roadLookup(state);
  return { state, road, cuts: roadCuts(roads, road).map((cut) => `${CORNER_POS[cut.corner]} ${cut.kind}`) };
}

describe('the cuts a road tile may hold', () => {
  it('a tile standing alone takes none', () => {
    expect(cutsOf([]).cuts).toEqual([]);
  });

  it('an end tile takes its far corners round, the right one as seen from the join first', () => {
    expect(cutsOf(['W']).cuts).toEqual(['BR round', 'TR round']);
    expect(cutsOf(['N']).cuts).toEqual(['BL round', 'BR round']);
    expect(cutsOf(['E']).cuts).toEqual(['TL round', 'BL round']);
    expect(cutsOf(['S']).cuts).toEqual(['TR round', 'TL round']);
  });

  it('a corner tile takes its outer corner round, then straight', () => {
    expect(cutsOf(['W', 'N']).cuts).toEqual(['BR round', 'BR direct']);
    expect(cutsOf(['N', 'E']).cuts).toEqual(['BL round', 'BL direct']);
    expect(cutsOf(['E', 'S']).cuts).toEqual(['TL round', 'TL direct']);
    expect(cutsOf(['S', 'W']).cuts).toEqual(['TR round', 'TR direct']);
  });

  it('a tile joined on opposite sides, on three or on four takes none', () => {
    for (const joins of [['W', 'E'], ['N', 'S'], ['W', 'N', 'E'], ['N', 'E', 'S'], ['W', 'N', 'E', 'S']] as const) {
      expect(cutsOf(joins).cuts, joins.join('+')).toEqual([]);
    }
  });

  it('a tile of another surface is no join', () => {
    const state = makeState(12, 12);
    const road = addRoad(state, 5, 5);
    addRoad(state, 4, 5, undefined, 'path-cobblestone');
    addRoad(state, 6, 5);
    expect(roadCuts(roadLookup(state), road).map((cut) => CORNER_POS[cut.corner])).toEqual(['TL', 'BL']);
  });

  it('a tile of a surface that draws its tiles whole takes none, and reads whole whatever it stores', () => {
    const state = makeState(12, 12);
    const road = addRoad(state, 5, 5, ['square', 'square', 'square', 'fan']);
    addRoad(state, 4, 5);
    const roads = roadLookup(state);
    expect(roadCuts(roads, road).length, 'the surface takes cuts').toBe(2);
    const whole: typeof roads = (x, y) => roads(x, y);
    whole.uncut = () => true;
    expect(roadCuts(whole, road)).toEqual([]);
    expect(roadCellShape(whole, road).state).toBe(0);
    expect(roadCornersHeld(whole, road)).toEqual(['square', 'square', 'square', 'square']);
  });

  it('every cut it names reads back as that cut on the map', () => {
    for (const joins of [['W'], ['N'], ['E'], ['S'], ['W', 'N'], ['N', 'E'], ['E', 'S'], ['S', 'W']] as const) {
      const { state, road } = cutsOf(joins);
      const roads = roadLookup(state);
      for (const cut of roadCuts(roads, road)) {
        const held = { ...road, corners: roadStateCorners(cut.state) };
        expect(roadShapeAllowed(roads, road, held.corners), `${joins.join('+')} state ${cut.state}`).toBe(true);
        expect(roadCutOnMap(cut.state, roadCellShape(roads, road).conn)).toEqual({ corner: cut.corner, kind: cut.kind });
      }
    }
  });
});

describe('a tile holding a cut its neighbours do not allow', () => {
  const BR_ROUND: Corners = ['square', 'square', 'square', 'fan'];
  const TR_STRAIGHT: Corners = ['tri-SE', 'tri-SE', 'square', 'square'];
  const WEDGE: Corners = ['square', 'fan', 'square', 'fan'];

  it('reads whole and is kept whole: any cut alone, a straight cut or both far corners on an end', () => {
    for (const [joins, corners] of [[[], BR_ROUND], [[], TR_STRAIGHT], [[], WEDGE], [['W'], TR_STRAIGHT], [['W'], WEDGE], [['W', 'E'], BR_ROUND]] as const) {
      const { state, road } = cutsOf(joins, [...corners]);
      const roads = roadLookup(state);
      expect(roadCellShape(roads, road).state, `${joins.join('+')} ${corners.join(',')}`).toBe(0);
      expect(roadShapeAllowed(roads, road, road.corners!)).toBe(false);
      expect(roadCornersHeld(roads, road), 'the repair squares it').toEqual(['square', 'square', 'square', 'square']);
    }
  });

  it('keeps a cut that fits as it is', () => {
    const { state, road } = cutsOf(['W'], [...BR_ROUND]);
    const roads = roadLookup(state);
    expect(roadCellShape(roads, road).state).toBe(1);
    expect(roadCornersHeld(roads, road)).toBe(road.corners);
  });

  it('moves a round end to the outer corner when the tile becomes a corner tile', () => {
    // Joined on its west with its lower far corner round, then joined on its south too: the outer corner is the upper right.
    const { state, road } = cutsOf(['W', 'S'], [...BR_ROUND]);
    const roads = roadLookup(state);
    const held = roadCornersHeld(roads, road);
    expect(roadShapeAllowed(roads, road, held)).toBe(true);
    const cut = roadCuts(roads, road).find((c) => roadShapeAllowed(roads, road, roadStateCorners(c.state)) && roadStateCorners(c.state).join() === held.join());
    expect(cut && `${CORNER_POS[cut.corner]} ${cut.kind}`).toBe('TR round');
  });

  it('squares a straight corner cut when the tile becomes an end', () => {
    const { state, road } = cutsOf(['W'], ['square', 'square', 'tri-NE', 'tri-NE']);
    expect(roadCornersHeld(roadLookup(state), road)).toEqual(['square', 'square', 'square', 'square']);
  });
});
