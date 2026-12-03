/**
 * The 3D placement ghost reads as one body. A model is merged from parts (a trunk inside a canopy),
 * so one translucent pass would show every interior face; a depth-only pre-pass over the same geometry
 * makes the colour pass fail the depth test behind the surface. During a drag the validity tint swaps
 * cached materials and a pointer sample allocates nothing.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { OverlayLayer3D } from '../../../../view/map3d/layers/overlay-layer';
import { modelGeometry, groupModelGeometry } from '../../../../view/map3d/models/build-model';
import { objectInstance } from '../../../../view/map3d/geometry/object-meshes';
import { getAllItems } from '../../../../state/catalog';
import { isBridge, isRamp } from '../../../../core/model/traits';
import { hasModel } from '../../../../view/map3d/models/registry';
import { TerrainType, type GridState } from '../../../../core/model/types';
import { makeState } from '../../../_support/map-state';
import { mixedCellSet, cellSet, evidenceOn } from '../../../../core/grid/grids';
import { surfaceY } from '../../../../view/map3d/geometry/coords';
import { loadEveryModel } from '../../../_support/models';

// A scene fetches the models it draws; these tests read every spec at once.
await loadEveryModel();

/** A multi-part model: trunk cylinders standing inside overlapping canopy spheres. */
const TREE = 'tree-apple';

const overlayFor = (gs: GridState) => new OverlayLayer3D({ state: () => gs, requestRender: () => {} });

/** Whether `mesh` is a terrain block mesh: its paint loses every depth tie with the map's faces. */
const isBlock = (mesh: THREE.Mesh): boolean => (mesh.material as THREE.Material).depthFunc === THREE.LessDepth;

/** The item bodies' colour-pass meshes the overlay group holds (the pre-pass rides as their child). */
function bodies(o: OverlayLayer3D): THREE.Mesh[] {
  return o.group.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh && c.children.length > 0 && !isBlock(c as THREE.Mesh));
}

function prepassOf(mesh: THREE.Mesh): THREE.Mesh {
  const depth = mesh.children[0] as THREE.Mesh;
  expect(depth?.isMesh).toBe(true);
  return depth;
}

describe('3D placement ghost: depth pre-pass', () => {
  it('the model this pins really is multi-part', () => {
    expect(hasModel(TREE)).toBe(true);
    // The parts merge into one geometry, so the whole body is a single translucent draw.
    expect(modelGeometry(TREE)!.getAttribute('position').count).toBeGreaterThan(100);
  });

  it('draws the body as a depth-only pass plus a translucent colour pass over ONE geometry', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    o.showPlacementGhost({ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }, true);

    const [mesh] = bodies(o);
    expect(mesh).toBeDefined();
    const depth = prepassOf(mesh!);
    expect(depth.geometry).toBe(mesh!.geometry); // one geometry, so the two passes cannot disagree

    const colorMat = mesh!.material as THREE.MeshBasicMaterial;
    expect(colorMat.transparent).toBe(true);
    expect(colorMat.depthTest).toBe(true);     // the pre-pass is only useful if the colour pass reads it
    expect(colorMat.depthWrite).toBe(false);

    const depthMat = depth.material as THREE.MeshBasicMaterial;
    expect(depthMat.colorWrite).toBe(false);
    expect(depthMat.depthWrite).toBe(true);
    expect(depthMat.depthTest).toBe(true);
    // Transparent, so renderOrder (not the opaque queue's z sort) fixes when it runs.
    expect(depthMat.transparent).toBe(true);
  });

  it('orders the pre-pass before the colour pass and BOTH after the cell decals', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    o.showGhost(mixedCellSet('object', [{ x: 6, y: 6 }]), { placement: true, valid: true });
    o.flush();
    o.showPlacementGhost({ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }, true);

    const [mesh] = bodies(o);
    const depth = prepassOf(mesh!);
    expect(depth.renderOrder).toBeLessThan(mesh!.renderOrder);
    // The pre-pass runs after every decal, so its depth cannot punch out the wash under a canopy.
    const decals = o.group.children.filter((c) => (c as THREE.Mesh).isMesh && c.children.length === 0);
    expect(decals.length).toBeGreaterThan(0);
    for (const d of decals) expect(d.renderOrder).toBeLessThan(depth.renderOrder);
  });

  it('swaps cached materials on a validity flip instead of building them', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    o.showPlacementGhost({ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }, true);
    const mesh = bodies(o)[0]!;
    const green = mesh.material as THREE.MeshBasicMaterial;
    const depthMat = prepassOf(mesh).material;

    o.showPlacementGhost({ catalogId: TREE, x: 7, y: 6, rotation: 0, elevation: 0 }, false);
    const red = mesh.material as THREE.MeshBasicMaterial;
    expect(red).not.toBe(green);
    expect(red.color.getHex()).not.toBe(green.color.getHex());

    o.showPlacementGhost({ catalogId: TREE, x: 8, y: 6, rotation: 0, elevation: 0 }, true);
    expect(mesh.material).toBe(green);   // the same instance, not an equal one
    o.showPlacementGhost({ catalogId: TREE, x: 9, y: 6, rotation: 0, elevation: 0 }, false);
    expect(mesh.material).toBe(red);
    expect(prepassOf(mesh).material).toBe(depthMat); // colourless: one material for both tints
  });

  it('reuses meshes across pointer samples — a drag allocates nothing', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    o.showPlacementGhost({ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }, true);
    const mesh = bodies(o)[0]!;
    const depth = prepassOf(mesh);
    for (let i = 0; i < 20; i++) o.showPlacementGhost({ catalogId: TREE, x: 6 + i, y: 6, rotation: 0, elevation: 0 }, i % 2 === 0);
    expect(bodies(o)).toEqual([mesh]);
    expect(prepassOf(mesh)).toBe(depth);
  });

  it('gives every member of a group drag ghost its own pre-pass, and pools them', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    const member = (i: number) => ({ catalogId: TREE, x: 4 + i * 2, y: 4, rotation: 0, elevation: 0 });

    o.showGroupPlacementGhost([member(0), member(1), member(2)], true);
    const three = bodies(o);
    expect(three.length).toBe(3);
    for (const m of three) {
      const d = prepassOf(m);
      expect(d.geometry).toBe(m.geometry);
      expect((d.material as THREE.MeshBasicMaterial).colorWrite).toBe(false);
      expect(d.renderOrder).toBeLessThan(m.renderOrder);
    }

    o.showGroupPlacementGhost([member(0), member(1)], false);
    const two = bodies(o);
    expect(two.length).toBe(2);
    expect(two).toEqual(three.slice(0, 2)); // shrinking pops, it does not rebuild
  });

  it('leaves renderOrder 1 and 2 to the ghost: every other overlay object stays at 0', () => {
    // A Group's renderOrder is shared by its subtree, so children sort by their own number: anything
    // else at 1 or more would draw after the pre-pass and be depth-clipped by it.
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    const cells = [{ x: 6, y: 6 }, { x: 7, y: 6 }];
    o.showGhost(mixedCellSet('terrain', cells), { placement: true, valid: true });
    o.flush();
    o.showSelection({ x: 8, y: 8, w: 2, h: 2 }, 'object');
    o.showHover({ x: 10, y: 10, w: 1, h: 1 }, 'object');
    o.showBand({ x: 2, y: 2, w: 4, h: 4 });
    o.showBuildableRegion(cellSet('terrain', cells));
    o.showPath(cellSet('terrain', cells));
    o.flashCommit([cellSet('terrain', cells)]);
    o.flashErrors([{ ruleId: 'V-TEST', message: 'x', ...evidenceOn('terrain', cells) }]);
    o.showPlacementGhost({ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }, true);
    o.showGroupPlacementGhost([
      { catalogId: TREE, x: 12, y: 6, rotation: 0, elevation: 0 },
      { catalogId: TREE, x: 14, y: 6, rotation: 0, elevation: 0 },
    ], true);

    const ghosts = bodies(o);
    expect(ghosts.length).toBe(3);              // the hover ghost plus both group members
    const claimed = new Set<THREE.Object3D>(ghosts.flatMap((m) => [m, prepassOf(m)]));
    const drawn: THREE.Object3D[] = [];
    o.group.traverse((c) => { if ((c as THREE.Mesh).material) drawn.push(c); });
    expect(drawn.length).toBeGreaterThan(claimed.size); // the other features really are in the scene

    for (const obj of drawn) {
      if (claimed.has(obj)) continue;
      expect(obj.renderOrder, obj.type).toBe(0);
    }
  });

  it('draws built terrain as blocks at their landing layer, with members standing on them', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    const blocks = [6, 7].map((x) => ({ x, y: 6, terrain: { type: TerrainType.Mountain, elevation: 2 } }));
    o.showGhost(mixedCellSet('terrain', blocks), { placement: true, valid: true, blocks });
    o.flush();
    o.showGroupPlacementGhost([{ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 2 }], true, true);
    const solid = o.group.children.find((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh && isBlock(c as THREE.Mesh))!;
    // A translucent block shows only its nearest surface: its own pre-pass over the same geometry
    // runs first, so a back wall or a block behind another fails the colour pass's depth test.
    const depth = prepassOf(solid);
    expect(depth.geometry).toBe(solid.geometry);
    expect(depth.renderOrder).toBeLessThan(solid.renderOrder);
    expect((depth.material as THREE.Material).depthWrite).toBe(true);
    expect((depth.material as THREE.Material).colorWrite).toBe(false);
    solid.geometry.computeBoundingBox();
    const box = solid.geometry.boundingBox!;
    expect(box.max.y).toBeCloseTo(surfaceY(2));
    expect(box.max.x - box.min.x).toBeCloseTo(2);
    // The tree stands on the blocks' top, not on the bare map under them.
    const [tree] = bodies(o);
    expect(tree!.position.y).toBeCloseTo(surfaceY(2));

    o.showGroupPlacementGhost([{ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }], true);
    expect(bodies(o)[0]!.position.y).toBeCloseTo(surfaceY(0));
    o.clearGhost();
    o.flush();
    expect(bodies(o)).toHaveLength(0);
    expect(o.group.children.includes(solid)).toBe(false);
  });

  it('hiding the body hides its pre-pass with it', () => {
    const gs = makeState(24, 24) as GridState;
    const o = overlayFor(gs);
    o.showPlacementGhost({ catalogId: TREE, x: 6, y: 6, rotation: 0, elevation: 0 }, true);
    const mesh = bodies(o)[0]!;
    // As a child, the pre-pass is skipped by three.js whenever the body is invisible.
    expect(prepassOf(mesh).parent).toBe(mesh);
    o.clearGhost();
    expect(mesh.visible).toBe(false);
  });
});


describe('span placement model previews', () => {
  for (const item of getAllItems().filter(item => isBridge(item) || isRamp(item))) {
    it(`uses the placed geometry, colours and transform for ${item.id}`, () => {
      const gs = makeState(24, 24) as GridState;
      const overlay = overlayFor(gs);
      for (const rotation of [0, 90, 180, 270] as const) {
        const spanLength = isBridge(item) ? 5 : undefined;
        const resolved = objectInstance(gs, { id: 'span', catalogId: item.id, position: { x: 6.5, y: 8 }, rotation, elevation: 2, spanLength })!;
        overlay.showPlacementGhost({ catalogId: item.id, x: 6.5, y: 8, rotation, elevation: 2, spanLength }, true);
        const mesh = bodies(overlay)[0]!;
        expect(mesh.geometry).toBe(groupModelGeometry(resolved.groupKey, 'full'));
        const inst = resolved.inst;
        expect(mesh.position.toArray()).toEqual([inst.x, inst.y, inst.z]);
        expect(mesh.scale.toArray()).toEqual([inst.scaleX, inst.scaleY, inst.scaleZ]);
        expect(mesh.rotation.y).toBe(inst.rotationY);
        const material = mesh.material as THREE.MeshLambertMaterial;
        expect(material.isMeshLambertMaterial).toBe(true);
        expect(material.vertexColors).toBe(true);
        expect(material.color.getHex()).toBe(0xffffff);
      }
      overlay.dispose();
    });
  }
});
