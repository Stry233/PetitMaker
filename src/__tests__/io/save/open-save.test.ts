import { describe, expect, it } from 'vitest';
import { loadParsedSave, openSave } from '../../../io/save/open-save';
import { parseSave } from '../../../io/save/parse';
import { serialize } from '../../../io/save/json-codec';
import { baseTerrain, baseTerrainAt, createGridState } from '../../../core/model/planet/template';
import { templateAnchor } from '../../../core/model/planet/landmarks';
import { footprintTerrain } from '../../../core/grid/footprint';
import { getMapTemplate } from '../../../config/maps';
import { encodePlanetTerrain } from '../../../core/model/terrain-text';
import { bumpObjectsVersion } from '../../../core/model/grid-model';
import { TerrainType, type PlacedObject } from '../../../core/model/types';

/** A Hexia save written without the ground its plaza stands on, and the cell it left bare. */
function saveWithoutAnchorGround(): { json: string; x: number; y: number } {
  const state = createGridState(getMapTemplate('hexia'));
  const a = templateAnchor(state.template)!;
  const r = footprintTerrain({ x: a.x, y: a.y, w: a.width, h: a.height });
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    if (!baseTerrainAt(state.template, x, y)) continue;
    state.cells[y]![x]!.terrain = null;
    return { json: serialize(state), x, y };
  }
  throw new Error('no template ground under the plaza');
}

describe('loadParsedSave', () => {
  it('opens a save with its own cells, never its planet\'s original terrain', () => {
    const hexia = getMapTemplate('hexia');
    const plane = [...baseTerrain(hexia)];
    plane[40 * hexia.width + 40] = { type: TerrainType.Mountain, elevation: 2 };
    const planet = { ...hexia, cells: encodePlanetTerrain(plane) };
    const flat = createGridState(planet);
    const { state, cleared } = loadParsedSave(parseSave(JSON.parse(serialize(flat)), { template: planet }));
    expect(state.cells[40]![40]!.terrain).toBeNull();
    expect(cleared.report).toBeUndefined();
  });

  it('decodes a save and clears under its landmarks, reporting what it changed', () => {
    const { json, x, y } = saveWithoutAnchorGround();
    const { state, cleared } = loadParsedSave(parseSave(JSON.parse(json)));
    expect(cleared.restored).toBe(1);
    expect(state.cells[y]![x]!.terrain).not.toBeNull();
  });

  it('[PLAN-27] opens a Tafa map holding a flower past the planet\'s ground and a hill against it, the flower set aside and the hill given back', () => {
    const state = createGridState(getMapTemplate('tafa'));
    // 117,5 lies past the game's buildable ground on Tafa's north shore; 116,5 is the grass south of the next such cell.
    state.cells[5]![116]!.terrain = { type: TerrainType.Mountain, elevation: 1 };
    const flower: PlacedObject = { id: 'flower-past-the-ground', catalogId: 'flower-portulaca-white', position: { x: 117, y: 5 }, rotation: 0, elevation: 0 };
    state.objects.set(flower.id, flower);
    bumpObjectsVersion(state, { added: [flower] });
    const { state: opened, cleared } = loadParsedSave(parseSave(JSON.parse(serialize(state))));
    expect(opened.cells[5]![116]!.terrain).toBeNull();
    expect([...opened.objects.values()].map((o) => o.catalogId)).not.toContain(flower.catalogId);
    expect(cleared.report?.objects.map((o) => `${o.object.catalogId} ${o.object.position.x},${o.object.position.y}`)).toEqual(['flower-portulaca-white 117,5']);
  });

  it('is the path openSave takes', () => {
    const { json, x, y } = saveWithoutAnchorGround();
    const state = openSave(json, getMapTemplate('hexia'));
    expect(state.cells[y]![x]!.terrain).not.toBeNull();
  });
});
