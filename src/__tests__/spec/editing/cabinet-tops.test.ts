/** EDIT-83: a table, and a cabinet, a kitchen counter, a nightstand or a stove the game lets a player
 *  use as one, holds on its top an item that may stand on a table, where its model has that top. */
import { beforeAll, describe, expect } from 'vitest';
import * as THREE from 'three';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { tableTopRect, tableUnder } from '../../../state/objects/table-top';
import { standingLift } from '../../../state/objects/stand-height';
import { objectRect } from '../../../state/objects/object-geometry';
import { isTable, tableTopHeight, tableTopPart } from '../../../core/model/catalog/traits';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import type { GridState, PlacedObject, Rotation } from '../../../core/model/types';
import { getAllItems } from '../../../state/catalog/catalog';
import { loadModels } from '../../../view/map3d/models/registry';
import { groupModelGeometry } from '../../../view/map3d/models/build-model';
import { objectInstance } from '../../../view/map3d/geometry/objects/object-meshes';
import { cellCornerWorld } from '../../../view/map3d/geometry/coords';

/** A 1 by 1 item for the ground or a table. */
const CUP = 'decoration-gray-coffee-cup';

/** Places `host` on open ground and the cup on its anchor cell; returns what the cup's placement came to. */
function cupOn(host: string) {
  const w = world();
  const at = w.openGround(6, 6);
  const stood = w.place(host, at.x + 2, at.y + 2);
  if (!stood.ok) throw new Error(`${host} refused: ${stood.refusedBy.join(', ')}`);
  const cup = w.place(CUP, at.x + 2, at.y + 2);
  const placed = cup.ok ? w.object(cup.id!)! : undefined;
  return {
    cup,
    stands: placed ? tableUnder(w.state, placed)?.obj.id === stood.id : false,
    lift: placed ? standingLift(w.state, placed) : 0,
  };
}

describe('furniture the game uses as a table holds a decoration on its top', () => {
  spec('EDIT-83', 'a table of the build menu does', () => {
    const { cup, stands } = cupOn('furniture-marble-square-table');
    expect(cup.refusedBy).toEqual([]);
    expect(stands).toBe(true);
  });

  for (const [name, host] of [
    ['the Cocoa Cookie Cabinet', 'furniture-cocoa-cookie-cabinet'],
    ['the Sunbeam Stove', 'utility-sunbeam-stove'],
    ['the Retro Sideboard', 'furniture-retro-long-storage-cabinet'],
  ] as const) {
    spec('EDIT-83', `${name} does, above the ground`, () => {
      const { cup, stands, lift } = cupOn(host);
      expect(cup.refusedBy).toEqual([]);
      expect(stands).toBe(true);
      expect(lift).toBeGreaterThan(0);
    });
  }

  spec('EDIT-83', 'a decoration beside such a cabinet stands on the ground, as it did before the cabinet had a top', () => {
    const w = world();
    const at = w.openGround(6, 6);
    const cabinet = w.place('furniture-retro-long-storage-cabinet', at.x + 2, at.y + 2);
    const cup = w.place(CUP, at.x + 4, at.y + 2);
    expect(cabinet.ok && cup.ok).toBe(true);
    const placed = w.object(cup.id!)!;
    expect(tableUnder(w.state, placed)).toBeNull();
    expect(standingLift(w.state, placed)).toBe(0);
  });

  spec('EDIT-83', 'a shelf the game sets nothing on does not', () => {
    const { cup } = cupOn('furniture-general-store-shelf');
    expect(cup.ok).toBe(false);
  });
});

/** A face of a model where the 3D view stands it: its corners in world x and z, each corner's height
 *  above the model's base in cells, and whether it lies level. */
interface Face { ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number; level: boolean }

/** A surface within this of a top's height is that top, and what rises within `ON_IT` above it stands
 *  on it, in cells: 0.04 cell is 2.4 cm at the game's size, under a sixth of the cup's height. */
const NEAR = 0.04, ON_IT = 0.3;
/** The least share of a cell that makes it a place to stand, and the sample points along a cell's side. */
const OPEN = 0.25, SAMPLES = 10;

/** The faces of the model the 3D view draws for `obj`, where it draws them. */
function modelFaces(state: GridState, obj: PlacedObject): Face[] {
  const drawn = objectInstance(state, obj);
  const geometry = drawn && groupModelGeometry(drawn.groupKey, 'full');
  if (!drawn || !geometry) throw new Error(`${obj.catalogId} has no model`);
  const { inst } = drawn;
  const stand = new THREE.Matrix4().compose(
    new THREE.Vector3(inst.x, inst.y, inst.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), inst.rotationY),
    new THREE.Vector3(inst.scaleX, inst.scaleY, inst.scaleZ),
  );
  const position = geometry.getAttribute('position'), index = geometry.getIndex();
  const corner = (i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(stand);
  const faces: Face[] = [];
  for (let i = 0; i + 2 < (index ? index.count : position.count); i += 3) {
    const a = corner(i), b = corner(i + 1), c = corner(i + 2);
    const normal = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
    const area = normal.length();
    // Level: within about 18 degrees of horizontal, whichever way the face is wound.
    faces.push({
      ax: a.x, ay: a.y - inst.y, az: a.z, bx: b.x, by: b.y - inst.y, bz: b.z, cx: c.x, cy: c.y - inst.y, cz: c.z,
      level: area > 0 && Math.abs(normal.y) / area >= 0.95,
    });
  }
  return faces;
}

/** The share of the map cell at (x, y) where `faces` hold a level surface within `NEAR` of `height`
 *  above the model's base with nothing of the model on it. */
function openTopShare(faces: readonly Face[], state: GridState, x: number, y: number, height: number): number {
  const { width, height: rows } = state.template;
  let open = 0;
  for (let sy = 0; sy < SAMPLES; sy++) {
    for (let sx = 0; sx < SAMPLES; sx++) {
      const at = cellCornerWorld(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES, width, rows, PLACEMENT_GRID);
      let level = false, covered = false;
      for (const f of faces) {
        const d = (f.bz - f.cz) * (f.ax - f.cx) + (f.cx - f.bx) * (f.az - f.cz);
        if (Math.abs(d) < 1e-12) continue;
        const l1 = ((f.bz - f.cz) * (at.x - f.cx) + (f.cx - f.bx) * (at.z - f.cz)) / d;
        const l2 = ((f.cz - f.az) * (at.x - f.cx) + (f.ax - f.cx) * (at.z - f.cz)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        const above = l1 * f.ay + l2 * f.by + l3 * f.cy - height;
        if (f.level && Math.abs(above) <= NEAR) level = true;
        if (above > NEAR && above <= ON_IT) covered = true;
      }
      if (level && !covered) open++;
    }
  }
  return open / (SAMPLES * SAMPLES);
}

const tables = getAllItems().filter(isTable);
const kindOf = (item: (typeof tables)[number]): string => item.furnishing?.part ?? 'piece';

describe('a top is where the model has one, at the height of the top', () => {
  beforeAll(() => loadModels(tables.map((t) => t.id)));

  spec('EDIT-83', 'a table whose top is part of its footprint carries what stands on it through every quarter turn', () => {
    const table = tables.find((t) => tableTopPart(t));
    expect(table, 'the catalog holds a table whose top is part of its footprint').toBeDefined();
    const w = world();
    const at = w.openGround(8, 8);
    const stood = w.place(table!.id, at.x + 3, at.y + 3);
    const top = tableTopRect(w.object(stood.id!)!);
    const cup = w.place(CUP, top.x, top.y);
    expect(cup.refusedBy).toEqual([]);
    for (const to of [90, 180, 270, 0] as const) {
      const standing = w.object(stood.id!)!;
      const turned = w.sandbox.rotateObject(standing, to, { from: standing.rotation, to: standing.rotation + 90 });
      expect(turned.ok, `turned to ${to}`).toBe(true);
      expect(tableUnder(w.state, w.object(cup.id!)!)?.obj.id, `on the top at ${to}`).toBe(stood.id);
    }
  });

  for (const kind of new Set(tables.map(kindOf))) {
    spec('EDIT-83', `a ${kind} with a top takes a decoration on each cell where its model has a level surface at the top's height, and on no other cell`, () => {
      const w = world();
      const at = w.openGround(8, 8);
      const wrong: string[] = [];
      for (const table of tables.filter((t) => kindOf(t) === kind)) {
        const height = tableTopHeight(table)!;
        // A top over part of the footprint turns with its table, so it is read at every turn.
        for (const rotation of (tableTopPart(table) ? [0, 90, 180, 270] : [0]) as Rotation[]) {
          const stood = w.place(table.id, at.x + 2, at.y + 2, { rotation });
          if (!stood.ok) throw new Error(`${table.id} refused: ${stood.refusedBy.join(', ')}`);
          const obj = w.object(stood.id!)!;
          const faces = modelFaces(w.state, obj);
          const rect = objectRect(obj);
          for (let y = rect.y; y + 1 <= rect.y + rect.h; y++) {
            for (let x = rect.x; x + 1 <= rect.x + rect.w; x++) {
              const share = openTopShare(faces, w.state, x, y, height);
              const cup = w.place(CUP, x, y);
              if (cup.ok !== (share >= OPEN)) {
                wrong.push(`${table.id} turned ${rotation}, cell ${x - rect.x},${y - rect.y}: the model has a top at ${height} over ${share} of the cell and the cup ${cup.ok ? 'stands' : 'is refused'}`);
              }
              if (cup.ok) w.remove(cup.id!);
            }
          }
          w.remove(stood.id!);
        }
      }
      expect(wrong).toEqual([]);
    });
  }
});
