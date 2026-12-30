/** The 3D view draws each joining fence in the shape its neighbours give it, reaching toward the
 *  fences it joins, and keeps every fence beside an edit current as fences come, go and move. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { rect, world, type SpecWorld } from '../../../spec/_world';
import type { Rotation } from '../../../../core/base/coords';
import { CommandType, TerrainType, type GridState, type PlaceObjectCommand, type PlacedObject } from '../../../../core/model/types';
import { createDefaultRegistry } from '../../../../rules';
import { objectInstance, objectSlotInstances } from '../../../../view/map3d/geometry/objects/object-meshes';
import { objectBody } from '../../../../view/map3d/layers/body-outlines';
import { OverlayLayer3D } from '../../../../view/map3d/layers/overlay-layer';
import { visibilityView } from '../../../../view/map3d/geometry/terrain/visibility-view';
import { joinPreviewOf } from '../../../../state/objects/fence-joins';
import { objectElevation } from '../../../../state/objects/object-geometry';
import { makeState, setTerrain } from '../../../_support/map-state';
import { moveGroup } from '../../../../tools/objects';
import { showBlueprintGhost } from '../../../../tools/pointer/blueprint/blueprint-tool';
import { ObjectLayer3D, composeInstance } from '../../../../view/map3d/layers/object-layer';
import { loadModels, modelGroupKey } from '../../../../view/map3d/models/registry';
import { groupModelGeometry } from '../../../../view/map3d/models/build-model';
import { FENCE_SHAPES } from '../../../../core/model/catalog/fence-joins';

const FENCE = 'decoration-darkwood-fence';
/** A model coloured by the terrain it stands on, so its group differs from layer to layer. */
const RAMP = 'ramp-grassy';

/** A built 3D object layer drawing `state`'s objects. */
function layerOn(state: () => GridState, hidden: ReadonlySet<number> = new Set()): ObjectLayer3D {
  const layer = new ObjectLayer3D({
    scene: new THREE.Scene(),
    sharedMat: new THREE.MeshBasicMaterial(),
    modelMat: new THREE.MeshBasicMaterial(),
    state,
    hiddenLayers: () => hidden, contentShows: () => true,
    quality: () => 'full',
    running: () => true,
    requestRender: () => {},
    modelsArrived: () => {},
  });
  layer.buildAll();
  return layer;
}

/** A 3D object layer over `w`'s map, kept current by the map's own object events as the scene is. */
function layerOver(w: SpecWorld, hidden: Set<number> = new Set()): ObjectLayer3D {
  const layer = layerOn(() => w.state, hidden);
  w.sandbox.bus.on('objects-changed', (change) => { layer.applyChange(change); });
  return layer;
}

function put(w: SpecWorld, x: number, y: number, rotation: Rotation = 0): string {
  const out = w.place(FENCE, x, y, { rotation });
  if (!out.ok) throw new Error(`refused at ${x},${y}: ${out.refusedBy.join(', ')}`);
  return out.id!;
}

/** The mesh drawing `id`'s body, named by its group key. */
function bodyOf(layer: ObjectLayer3D, id: string) {
  const body = layer.drawn(id).next().value;
  if (!body) throw new Error(`${id} is not drawn`);
  return body;
}

const shapeOf = (layer: ObjectLayer3D, id: string): string | undefined => bodyOf(layer, id).group.mesh.name.split('|')[1];

/**
 * How far `id`'s drawn body reaches from its cell's centre toward the cell (dx, dy) away, x east and
 * y south, in cells: the furthest any vertex lies along that direction.
 */
function reach(layer: ObjectLayer3D, id: string, dx: number, dy: number): number {
  const { group, inst } = bodyOf(layer, id);
  const m = composeInstance(new THREE.Matrix4(), inst);
  const position = group.geo.getAttribute('position');
  const v = new THREE.Vector3();
  const len = Math.hypot(dx, dy);
  let best = -Infinity;
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(m);
    best = Math.max(best, ((v.x - inst.x) * dx + (v.z - inst.z) * dy) / len);
  }
  return best;
}

/** The distance from a cell's centre to its edge along (dx, dy), in cells. */
const edge = (dx: number, dy: number): number => (dx && dy ? Math.SQRT1_2 : 0.5);

/** A way out of a cell, x east and y south. */
type Way = readonly [dx: number, dy: number];

/** `id`'s body reaches the cell each joined way leads to, and stops short of each open way's. */
function expectReaches(layer: ObjectLayer3D, id: string, joined: readonly Way[], open: readonly Way[]): void {
  for (const [dx, dy] of joined) expect(reach(layer, id, dx, dy), `reach toward ${dx},${dy}`).toBeGreaterThan(edge(dx, dy) - 0.02);
  for (const [dx, dy] of open) expect(reach(layer, id, dx, dy), `reach toward ${dx},${dy}`).toBeLessThan(edge(dx, dy) - 0.05);
}

describe('fences joined in the 3D view', () => {
  beforeAll(async () => { await loadModels([FENCE, RAMP]); });

  it('keeps each fence beside a delete, an undo, a redo and a move in the shape its neighbours give it', () => {
    const w = world();
    const at = w.openGround(6, 3);
    const layer = layerOver(w);
    const run = [0, 1, 2].map((i) => put(w, at.x + i, at.y));
    expect(run.map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'end']);

    expect(w.remove(run[1]!).ok).toBe(true);
    expect([run[0]!, run[2]!].map((id) => shapeOf(layer, id))).toEqual(['lone', 'lone']);
    expect(w.undo()).toBe(true);
    expect(run.map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'end']);
    w.redo();
    expect([run[0]!, run[2]!].map((id) => shapeOf(layer, id))).toEqual(['lone', 'lone']);
    expect(w.undo()).toBe(true);

    // Two of the run move two rows down together, beside a fence there: they stay joined and join it,
    // and the one they left is lone.
    const left = put(w, at.x + 3, at.y + 2);
    expect(moveGroup(w.sandbox.executor, w.state, [run[1]!, run[2]!], { dx: 0, dy: 2 }).moved).toBe(2);
    expect(shapeOf(layer, run[0]!)).toBe('lone');
    expect([run[1]!, run[2]!, left].map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'end']);
  });

  it('draws the same shapes while the fences\' layer is hidden, and keeps them current there', () => {
    const w = world();
    const at = w.openGround(3, 1);
    const hidden = new Set<number>();
    const layer = layerOver(w, hidden);
    const run = [0, 1, 2].map((i) => put(w, at.x + i, at.y));
    const elevation = w.object(run[0]!)!.elevation;
    hidden.add(elevation);
    layer.applyVisibility([elevation]);
    expect(run.map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'end']);
    expect(w.remove(run[1]!).ok).toBe(true);
    // Still hidden: re-placed with its new shape, it stays out of sight.
    const { group, slot } = bodyOf(layer, run[0]!);
    const matrix = new THREE.Matrix4();
    group.mesh.getMatrixAt(slot, matrix);
    expect(new THREE.Vector3().setFromMatrixScale(matrix).length()).toBe(0);
    hidden.delete(elevation);
    layer.applyVisibility([elevation]);
    expect([run[0]!, run[2]!].map((id) => shapeOf(layer, id))).toEqual(['lone', 'lone']);
  });

  it('turns each shape to reach the fences it joins', () => {
    const w = world();
    const at = w.openGround(10, 4);
    const layer = layerOver(w);

    // An end reaches its neighbour, east of the first fence and west of the second, and keeps to its line:
    // a piece is a cell long, so only the ways across it stay open.
    const [west, east] = [put(w, at.x, at.y), put(w, at.x + 1, at.y)];
    expectReaches(layer, west, [[1, 0]], [[0, -1], [0, 1]]);
    expectReaches(layer, east, [[-1, 0]], [[0, -1], [0, 1]]);

    // A fence turned across a neighbour to its east keeps its turn and grows an arm east.
    const across = put(w, at.x + 3, at.y, 90);
    put(w, at.x + 4, at.y, 90);
    expect(shapeOf(layer, across)).toBe('side-arm');
    expectReaches(layer, across, [[1, 0]], [[-1, 0]]);

    // A bend from the west round to the south-east, a mirrored shape.
    const bend = put(w, at.x + 7, at.y + 1);
    put(w, at.x + 6, at.y + 1);
    put(w, at.x + 8, at.y + 2);
    expect(bodyOf(layer, bend).group.mesh.name.split('|').slice(1)).toEqual(['bend', 'm']);
    expectReaches(layer, bend, [[-1, 0], [1, 1]], [[-1, 1], [1, -1]]);
  });

  it('previews a move of an item that joins nothing at its destination in full, onto another layer too', () => {
    const state = makeState(32, 32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const inner = x >= 8 && x <= 19 && y >= 8 && y <= 19;
      setTerrain(state, x, y, TerrainType.Mountain, inner ? 2 : 1);
    }
    const registry = createDefaultRegistry();
    const cmd = registry.resolve<PlaceObjectCommand>({
      type: CommandType.PlaceObject, object: { id: 'ramp', catalogId: RAMP, position: { x: 12.5, y: 19 }, rotation: 0, elevation: 0 },
    }, state);
    expect(registry.validatePreCommand(cmd, state)).toEqual([]);
    state.objects.set(cmd.object.id, cmd.object);
    const layer = layerOn(() => state);

    const there: PlacedObject = { ...cmd.object, position: { x: 19, y: 12.5 }, rotation: 90, elevation: 1 };
    const target = objectInstance(state, there)!;
    expect(target.groupKey).not.toBe(objectInstance(state, cmd.object)!.groupKey);
    layer.showAt(there);
    const { group, slot } = bodyOf(layer, 'ramp');
    const shown = new THREE.Matrix4();
    group.mesh.getMatrixAt(slot, shown);
    const want = composeInstance(new THREE.Matrix4(), target.inst);
    shown.elements.forEach((v, i) => expect(v).toBeCloseTo(want.elements[i]!, 5));
  });

  it('shows the fences a carried or dragged fence touches as it would leave them, and restores them when the preview ends', () => {
    const w = world();
    const at = w.openGround(6, 5);
    const layer = layerOver(w);
    const lone = put(w, at.x + 5, at.y + 4);
    const ghost: PlacedObject = { ...w.object(lone)!, id: 'ghost', position: { x: at.x + 4, y: at.y + 4 } };
    const carried = joinPreviewOf(w.state, [ghost]);
    expect(layer.previewJoins(carried)).toBe(true);
    expect(shapeOf(layer, lone)).toBe('end');
    expect(layer.previewJoins(joinPreviewOf(w.state, [ghost]))).toBe(false);
    expect(layer.previewJoins(null)).toBe(true);
    expect(shapeOf(layer, lone)).toBe('lone');

    // Three of a run of four dragged two rows down: they stand there joined, and the one they left is lone.
    const [left, ...run] = [0, 1, 2, 3].map((i) => put(w, at.x + i, at.y));
    const moved = run.map((id) => { const o = w.object(id)!; return { ...o, position: { x: o.position.x, y: o.position.y + 2 } }; });
    layer.previewJoins(joinPreviewOf(w.state, moved));
    expect([left!, ...run].map((id) => shapeOf(layer, id))).toEqual(['lone', 'end', 'straight', 'end']);
    moved.forEach((o) => expect(bodyOf(layer, o.id).inst.z).toBeCloseTo(objectInstance(w.state, o)!.inst.z));
    layer.previewJoins(null);
    expect([left!, ...run].map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'straight', 'end']);
    run.forEach((id) => expect(bodyOf(layer, id).inst.z).toBeCloseTo(objectInstance(w.state, w.object(id)!)!.inst.z));
  });

  it('changes the fences around a move\'s origin and target only while its drop would be accepted', () => {
    const w = world();
    const at = w.openGround(6, 3);
    const layer = layerOver(w);
    const [left, ...run] = [0, 1, 2, 3].map((i) => put(w, at.x + i, at.y));
    const beside = put(w, at.x + 4, at.y + 2);
    // Wired as the scene wires its move preview.
    const overlay = new OverlayLayer3D({
      state: () => w.state, requestRender: () => {},
      moveObjects: (destinations, valid) => { layer.previewJoins(joinPreviewOf(w.state, destinations), valid); },
    });
    const moved = run.map((id) => { const o = w.object(id)!; return { ...o, position: { x: o.position.x, y: o.position.y + 2 } }; });
    const around = () => [left!, beside].map((id) => shapeOf(layer, id));

    // Refused: the fences around stay as they stand, and the moved fences stand at the target joined.
    overlay.showObjectMove(moved, false);
    expect(around()).toEqual(['end', 'lone']);
    expect(run.map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'straight']);
    moved.forEach((o) => expect(bodyOf(layer, o.id).inst.z).toBeCloseTo(objectInstance(w.state, o)!.inst.z));
    overlay.showObjectMove(moved, true);
    expect(around()).toEqual(['lone', 'end']);
    overlay.showObjectMove(moved, false);
    expect(around()).toEqual(['end', 'lone']);
    overlay.clearGhost();
    expect([left!, ...run, beside].map((id) => shapeOf(layer, id))).toEqual(['end', 'straight', 'straight', 'end', 'lone']);
    overlay.dispose();
  });

  it('joins a valid placement ghost to the placed fences beside it, a group ghost\'s members to each other, and lets go when it hides', () => {
    const w = world();
    const at = w.openGround(4, 1);
    const layer = layerOver(w);
    const placed = put(w, at.x, at.y);
    const overlay = new OverlayLayer3D({ state: () => w.state, requestRender: () => {}, previewJoins: (p) => { layer.previewJoins(p); } });
    const elevation = w.object(placed)!.elevation;
    const member = (x: number) => ({ catalogId: FENCE, x, y: at.y, rotation: 0, elevation });
    // A refused placement gives its neighbours nothing; the same ghost made valid joins them.
    overlay.showPlacementGhost(member(at.x + 1), false);
    expect(shapeOf(layer, placed)).toBe('lone');
    overlay.showPlacementGhost(member(at.x + 1), true);
    expect(shapeOf(layer, placed)).toBe('end');
    overlay.showPlacementGhost(member(at.x + 1), false);
    expect(shapeOf(layer, placed)).toBe('lone');
    overlay.showPlacementGhost(member(at.x + 1), true);
    overlay.clearGhost();
    expect(shapeOf(layer, placed)).toBe('lone');

    overlay.showGroupPlacementGhost([member(at.x + 1), member(at.x + 2)], true);
    expect(shapeOf(layer, placed)).toBe('end');
    // The member between the placed fence and the other member is straight, the far one an end.
    const bodies = overlay.group.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.visible);
    const shapeShown = (body: THREE.Mesh) => FENCE_SHAPES.find((shape) => [false, true].some((mirror) =>
      groupModelGeometry(modelGroupKey(FENCE, elevation, { shape, mirror }), 'full') === body.geometry));
    expect(bodies.map(shapeShown)).toEqual(['straight', 'end']);
    overlay.clearGhost();
    expect(shapeOf(layer, placed)).toBe('lone');
    overlay.dispose();
  });

  it('previews a placed group moved whole as taken from where it stands, and a copy of it as added', () => {
    const w = world();
    const at = w.openGround(5, 4);
    const layer = layerOver(w);
    const group = [0, 1, 2].map((i) => put(w, at.x + i, at.y));
    const outside = put(w, at.x + 3, at.y);
    const overlay = new OverlayLayer3D({ state: () => w.state, requestRender: () => {}, previewJoins: (p) => { layer.previewJoins(p); } });
    // The group laid again `dy` rows down, under new ids as a placement lays it.
    const laid = (dy: number): PlacedObject[] => group.map((id, i) => {
      const o = w.object(id)!;
      return { ...o, id: `laid-${i}`, position: { x: o.position.x, y: o.position.y + dy } };
    });
    const ghost = (dy: number, moves?: readonly string[]) => ({
      cells: [], terrain: [], blocked: [], objects: laid(dy), skippedObjects: [], base: 0, ...(moves ? { moves } : null),
    });
    const shapes = (ids: readonly string[]) => ids.map((id) => shapeOf(layer, id));

    // Moved two rows down: the fence it leaves falls back, and the group stands as it is until the drop.
    showBlueprintGhost(overlay, ghost(2, group));
    expect(shapes([...group, outside])).toEqual(['end', 'straight', 'straight', 'lone']);
    // Moved one row down, its members do not reach toward the ghost beside them.
    showBlueprintGhost(overlay, ghost(1, group));
    expect(shapes(group)).toEqual(['end', 'straight', 'straight']);
    // A copy laid beside it is new fences, which the group joins.
    showBlueprintGhost(overlay, ghost(1));
    expect(shapeOf(layer, group[0]!)).not.toBe('end');
    overlay.clearGhost();
    expect(shapes([...group, outside])).toEqual(['end', 'straight', 'straight', 'end']);
    overlay.dispose();
  });

  it('outlines a selected fence in the shape it is drawn in while a layer above it is hidden', () => {
    const w = world();
    const hill = w.openGround(8, 8);
    for (const [level, rows] of [[1, 8], [2, 4]] as const) {
      const out = w.stroke(rect(hill, 8, rows), TerrainType.Mountain, level);
      if (!out.ok) throw new Error(`level ${level} was refused: ${out.refusedBy.join(', ')}`);
    }
    const layer = layerOver(w);
    const upper = put(w, hill.x + 3, hill.y + 2.5);
    const lower = put(w, hill.x + 3, hill.y + 3.5);
    expect([upper, lower].map((id) => objectElevation(w.state, w.object(id)!))).toEqual([2, 1]);
    // The view the overlay drapes over with layer 2 hidden reads the upper fence a layer down.
    const peeled = visibilityView(w.state, new Set([2]));
    const fence = w.object(lower)!;
    expect(objectSlotInstances(peeled, fence)[0]!.groupKey).not.toBe(objectSlotInstances(w.state, fence)[0]!.groupKey);

    const body = objectBody(peeled, fence, 'full', { on: w.state })!;
    const drawn = bodyOf(layer, lower);
    expect(body.geometry).toBe(drawn.group.geo);
    expect(body.matrix.elements).toEqual(composeInstance(new THREE.Matrix4(), drawn.inst).elements);
  });
});
