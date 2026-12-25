/**
 * Changing planet: the ways a map can start on the planet chosen, and a carried build, where what
 * stood on the old planet stands the same way on the new one, moved only by the offset between the
 * two planets' anchors.
 */
import { describe, it, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { planetFixture } from '../../_support/planet';
import { defaultStart, startsOffered } from '../../../editor/opening/planet-switch';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import { paintTerrainCommand, placeObjectCommand, trimTerrainCommand } from '../../../core/model/command-build';
import { TerrainType, type GridState, type MacroCoord, type PlacedObject } from '../../../core/model/types';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { candidateObject } from '../../../tools/objects';
import { buildTransfer } from '../../../tools/generation/transfer';

const PLATEAU = { x: 34, y: 20, w: 8, h: 8 };

/** A map on `planetId` with a one-layer plateau and a ramp placed against each of its four edges,
 *  each pressed on the plateau's edge cell as a person would. */
function rampsOn(planetId: string, item: string): { state: GridState; ramps: PlacedObject[] } {
  const state = createGridState(getMapTemplate(planetId));
  const executor = createExecutor(state, createDefaultRegistry());
  const cells: MacroCoord[] = [];
  for (let y = PLATEAU.y; y < PLATEAU.y + PLATEAU.h; y++)
    for (let x = PLATEAU.x; x < PLATEAU.x + PLATEAU.w; x++) cells.push({ x, y });
  expect(executor.execute(paintTerrainCommand(cells, TerrainType.Mountain, 1)).success).toBe(true);
  const midX = PLATEAU.x + PLATEAU.w / 2, midY = PLATEAU.y + PLATEAU.h / 2;
  const presses: MacroCoord[] = [
    { x: midX, y: PLATEAU.y + PLATEAU.h - 1 },
    { x: midX, y: PLATEAU.y },
    { x: PLATEAU.x + PLATEAU.w - 1, y: midY },
    { x: PLATEAU.x, y: midY },
  ];
  const ramps = presses.map((at, i) => {
    const ramp = candidateObject(getCatalogItem(item)!, at, 0, state, { id: `ramp-${i}` });
    expect(executor.execute(placeObjectCommand(ramp)).success).toBe(true);
    return state.objects.get(ramp.id)!;
  });
  expect(new Set(ramps.map((r) => r.rotation)).size).toBe(4);
  return { state, ramps };
}

describe('a carried build arrives as it stood', () => {
  it('[PLAN-24] a cut hill arriving beside the planet\'s own terrain of its height keeps its outer cuts, the corners facing that terrain square', () => {
    // The plaza of the planet left stands on bare ground; the one arrived at stands on a mountain one layer up.
    const state = createGridState(planetFixture({ terrain: null }));
    const target = planetFixture({ terrain: new Uint8Array(48 * 32).fill(1) });
    const base = createGridState(target).cells.flatMap((row, y) => row.flatMap((cell, x) => (cell.terrain ? [{ x, y }] : [])));
    const east = Math.max(...base.map((c) => c.x));
    const hill = { x: east + 1, y: base.filter((c) => c.x === east)[5]!.y };
    const executor = createExecutor(state, createDefaultRegistry());
    expect(executor.execute(paintTerrainCommand([hill], TerrainType.Mountain, 1)).success).toBe(true);
    expect(executor.execute(trimTerrainCommand(hill.x, hill.y, ['tri-SE', 'tri-SW', 'tri-NE', 'tri-NW'])).success).toBe(true);
    state.designNotes = { jobs: [{ order: 'Build a pond', summary: 'The pond is dug.' }] };
    const { dest, offset } = buildTransfer(state, target);
    // The design notes the map was opened with are the build's and come along, as its title does.
    expect(dest.designNotes).toEqual(state.designNotes);
    expect(offset).toEqual({ x: 0, y: 0 });
    expect(dest.cells[hill.y]![hill.x]!.terrain).toEqual({ type: TerrainType.Mountain, elevation: 1, corners: ['square', 'tri-SW', 'square', 'tri-NW'] });
  });

  for (const item of ['ramp-park-steps', 'ramp-plank']) {
    it(`[PLAN-24] keeps every ${item} against its cliff, turned as it was`, () => {
      const { state, ramps } = rampsOn('hexia', item);
      const { dest, offset, dropped } = buildTransfer(state, getMapTemplate('tafa'));
      expect(dropped.objects).toBe(0);
      for (const ramp of ramps) {
        const arrived = dest.objects.get(ramp.id);
        expect(arrived && { position: arrived.position, rotation: arrived.rotation, elevation: arrived.elevation }).toEqual({
          position: { x: ramp.position.x + offset.x, y: ramp.position.y + offset.y },
          rotation: ramp.rotation,
          elevation: ramp.elevation,
        });
      }
    });
  }
});

describe('the ways to start on a planet', () => {
  spec('PLAN-23', 'offers the original terrain, flat ground and the build, choosing the build when there is one, else the way new maps start', () => {
    const tafa = getMapTemplate('tafa');
    const plain = planetFixture({ terrain: null });
    expect(startsOffered({ target: tafa, startingOver: false, hasBuild: true })).toEqual(['original', 'flat', 'carry']);
    expect(startsOffered({ target: tafa, startingOver: false, hasBuild: false })).toEqual(['original', 'flat']);
    expect(startsOffered({ target: tafa, startingOver: true, hasBuild: true })).toEqual(['original', 'flat']);
    expect(startsOffered({ target: plain, startingOver: false, hasBuild: true })).toEqual(['flat', 'carry']);
    expect(startsOffered({ target: plain, startingOver: false, hasBuild: false })).toEqual(['flat']);
    for (const preferred of ['original', 'flat'] as const) {
      expect(defaultStart(['original', 'flat', 'carry'], preferred)).toBe('carry');
      expect(defaultStart(['original', 'flat'], preferred)).toBe(preferred);
      expect(defaultStart(['flat', 'carry'], preferred)).toBe('carry');
      expect(defaultStart(['flat'], preferred)).toBe('flat');
    }
  });
});
