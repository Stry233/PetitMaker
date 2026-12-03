/**
 * A model is fetched when its item is first drawn: an object whose model has not arrived is drawn by
 * nothing until it lands, then as its model, never as its category archetype first.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { GridState, PlacedObject } from '../../../../core/model/types';
import { __resetLoadedModels, loadModels, missingModels } from '../../../../config/catalog/models';
import { ObjectLayer3D } from '../../../../view/map3d/layers/object-layer';
import { OverlayLayer3D } from '../../../../view/map3d/layers/overlay-layer';
import { createGrid } from '../../../../core/model/grid-model';
import { DEFAULT_MAP } from '../../../../config/maps';

const tree: PlacedObject = { id: 't', catalogId: 'tree-apple', position: { x: 20, y: 20 }, rotation: 0, elevation: 0 };
const house: PlacedObject = { id: 'h', catalogId: 'building-myhouse', position: { x: 30, y: 20 }, rotation: 0, elevation: 0 };

function sceneOf(objects: PlacedObject[]) {
  const state: GridState = {
    template: DEFAULT_MAP, cells: createGrid(DEFAULT_MAP), objects: new Map(objects.map((o) => [o.id, o])),
    objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set(),
  };
  let arrived: () => void = () => {};
  const arrival = (): Promise<void> => new Promise((resolve) => { arrived = resolve; });
  const layer = new ObjectLayer3D({
    scene: new THREE.Scene(), sharedMat: new THREE.MeshLambertMaterial(), modelMat: new THREE.MeshLambertMaterial(),
    state: () => state, hiddenLayers: () => new Set(), quality: () => 'full', running: () => true,
    requestRender: () => {}, modelsArrived: () => arrived(),
  });
  const keys = (): string[] => [...layer.groups].filter(([, g]) => g.mesh.count > 0).map(([key]) => key).sort();
  return { state, layer, arrival, keys };
}

describe('an object whose model has not arrived', () => {
  beforeEach(() => __resetLoadedModels());

  it('is drawn by nothing until the model lands, then as the model', async () => {
    expect(missingModels([tree.catalogId, house.catalogId])).toHaveLength(2);
    const { layer, arrival, keys } = sceneOf([tree, house]);
    const landed = arrival();
    layer.buildAll();
    expect([...layer.groups.keys()]).toEqual([]);
    expect([...layer.drawn(tree.id)]).toEqual([]);
    await landed;
    expect(keys()).toEqual(['m:building-myhouse', 'm:tree-apple']);
    expect([...layer.groups.keys()].filter((key) => key.startsWith('a:'))).toEqual([]);
    expect([...layer.drawn(tree.id)]).toHaveLength(1);
  });

  it('stays off the scene when it is removed before the model lands', async () => {
    const { state, layer, arrival, keys } = sceneOf([]);
    state.objects.set(tree.id, tree);
    state.objects.set(house.id, house);
    const landed = arrival();
    layer.add(tree);
    layer.add(house);
    state.objects.delete(tree.id);
    layer.remove(tree.id);
    await landed;
    expect(keys()).toEqual(['m:building-myhouse']);
    expect([...layer.drawn(tree.id)]).toEqual([]);
  });

  it('stands in the placement ghost as its footprint alone until the model lands, then as the model', async () => {
    const { state } = sceneOf([]);
    const overlay = new OverlayLayer3D({ state: () => state, requestRender: () => {} });
    const body = (): THREE.Mesh | undefined => overlay.group.children
      .find((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.children.length > 0 && c.visible);
    overlay.showPlacementGhost({ catalogId: tree.catalogId, x: 20, y: 20, rotation: 0, elevation: 0 }, true);
    expect(body()).toBeUndefined();
    await loadModels([tree.catalogId]);
    expect((body()?.material as THREE.MeshLambertMaterial | undefined)?.vertexColors).toBe(true);
    overlay.dispose();
  });

  it('is placed at once when its model is already in', async () => {
    const first = sceneOf([tree]);
    const landed = first.arrival();
    first.layer.buildAll();
    await landed;
    const { layer, keys } = sceneOf([tree]);
    layer.buildAll();
    expect(keys()).toEqual(['m:tree-apple']);
  });
});
