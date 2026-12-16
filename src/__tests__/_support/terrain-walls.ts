/** The walls of the terrain the 3D view meshes, read back from the meshes: where ground of two heights
 *  meets, what closes the step between them, and whether each face there is of the kind its place asks. */
import type { CornerTrim, Corners, GridState } from '../../core/model/types';
import { TERRAIN_GRID } from '../../core/game/profile';
import { GROUND_SLAB_Y, cellCornerWorld } from '../../view/map3d/geometry/coords';
import type { MeshData, TerrainMeshes } from '../../view/map3d/geometry/types';
import { setTerrain, makeState } from './map-state';
import { TerrainType } from '../../core/model/types';

type P3 = readonly [number, number, number];
type Tri = readonly [P3, P3, P3];
/** The meshes that hide what stands behind them: `solid` and `ground` are lit, `under` is the ground under water. */
type Opaque = 'solid' | 'ground' | 'under';

export interface WallFault {
  /** `hole`: nothing closes the step. `hanging`: a face stands above both grounds. `under in air`: a face of the
   *  ground under water shows above the water, with no waterfall in front of it. `bare under water`: a step
   *  below a raised water surface has no face of the ground under water. `doubled`: two faces of a mountain's wall in one place.
   *  `under off its wall`: the ground under water stands in front of the lit wall it covers, which shows past its ends. */
  what: 'hole' | 'hanging' | 'under in air' | 'bare under water' | 'doubled' | 'under off its wall';
  /** The wall's plane (`x` or `z` held at `at`, in cells from the map's corner) and the point along it. */
  axis: 'x' | 'z'; at: number; along: number;
  from: number; to: number;
}

const EPS = 1e-6;
const STEP = 1 / 16;   // heights are sampled at the middle of every sixteenth of a layer
const NEAR = 0.05;     // a face this near a plane stands on it: a basin wall, the cliff behind a fall
const SHEET = 0.07;    // and a waterfall's sheet this near stands in front of it
const SLIGHT = 0.03;   // a step lower than this is none: a raised pool's bed lies just over the land slab

function triangles(mesh: MeshData): Tri[] {
  const out: Tri[] = [];
  const at = (i: number): P3 => [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!];
  for (let i = 0; i < mesh.index.length; i += 3) out.push([at(mesh.index[i]!), at(mesh.index[i + 1]!), at(mesh.index[i + 2]!)]);
  return out;
}

/** Whether (u, v) lies in the triangle whose corners are (u, v) pairs, its edges included. */
function inside(t: readonly (readonly [number, number])[], u: number, v: number): boolean {
  const s = [0, 1, 2].map((i) => {
    const [au, av] = t[i]!, [bu, bv] = t[(i + 1) % 3]!;
    return (bu - au) * (v - av) - (bv - av) * (u - au);
  });
  return s.every((d) => d >= -EPS) || s.every((d) => d <= EPS);
}

const TRIMS: Record<string, CornerTrim> = { s: 'square', f: 'fan', e: 'empty', nw: 'tri-NW', ne: 'tri-NE', sw: 'tri-SW', se: 'tri-SE' };

/** A map of `rows` of columns three cells in from every edge: `M3` a mountain to layer 3, `W2` water on
 *  layer 2, `.` open ground, `N0` ground that carries cuts; `[s/f/nw/e]` after a column gives its four
 *  corners (top left, top right, bottom left, bottom right: square, fan, a bevel by the part it keeps,
 *  empty), and `p` before them makes it a fillet, with the layer of its base after the `p` if it has one. */
export function terrainOf(rows: readonly string[]): GridState {
  const grid = rows.map((row) => row.trim().split(/\s+/));
  const state = makeState(Math.max(...grid.map((row) => row.length)) + 6, grid.length + 6);
  grid.forEach((row, j) => row.forEach((token, i) => {
    const m = /^([MWN])(\d+)(?:(p)(\d*))?(?:\[(.+)\])?$/.exec(token);
    if (!m) return;
    const type = m[1] === 'W' ? TerrainType.Water : m[1] === 'M' ? TerrainType.Mountain : TerrainType.None;
    setTerrain(state, i + 3, j + 3, type, Number(m[2]));
    const terrain = state.cells[j + 3]![i + 3]!.terrain!;
    if (m[3]) terrain.patchOnly = true;
    if (m[4]) terrain.patchBase = Number(m[4]);
    if (m[5]) terrain.corners = m[5].split('/').map((c) => TRIMS[c]!) as Corners;
  }));
  return state;
}

/** Every fault of the walls of `meshes`, the terrain of `state`: at each quarter of a cell along both
 *  axes, the top of the ground on either side is read from the level faces, and the step between the
 *  two must be closed once, by lit ground above a raised water surface and by the ground under water
 *  below it, with nothing standing above the higher side. A quadrant a cut shapes is left out: its
 *  walls follow the cut. */
export function wallFaults(state: GridState, meshes: TerrainMeshes): WallFault[] {
  const { width, height } = state.template;
  const origin = cellCornerWorld(0, 0, width, height, TERRAIN_GRID);
  const level: { tri: Tri; y: number; water: boolean }[] = [];
  const upright: Record<'x' | 'z', { tri: Tri; at: number; kind: Opaque | 'fall' }[]> = { x: [], z: [] };
  for (const kind of ['solid', 'ground', 'under', 'water', 'fall'] as const) {
    for (const tri of triangles(meshes[kind])) {
      const same = (k: 0 | 1 | 2): boolean => Math.abs(tri[0][k] - tri[1][k]) < EPS && Math.abs(tri[0][k] - tri[2][k]) < EPS;
      if (same(1)) { if (kind !== 'fall') level.push({ tri, y: tri[0][1], water: kind === 'water' }); }
      else if (kind === 'water') continue;
      else if (same(0)) upright.x.push({ tri, at: tri[0][0], kind });
      else if (same(2)) upright.z.push({ tri, at: tri[0][2], kind });
    }
  }
  // Level faces by the cells they reach, so a point asks only the faces over its own cell.
  const byCell = new Map<string, typeof level>();
  for (const face of level) {
    const xs = face.tri.map((p) => p[0]), zs = face.tri.map((p) => p[2]);
    for (let cx = Math.floor(Math.min(...xs) - EPS); cx <= Math.floor(Math.max(...xs) + EPS); cx++) {
      for (let cz = Math.floor(Math.min(...zs) - EPS); cz <= Math.floor(Math.max(...zs) + EPS); cz++) {
        const key = `${cx},${cz}`, list = byCell.get(key);
        if (list) list.push(face); else byCell.set(key, [face]);
      }
    }
  }
  /** The top of the ground at (x, z), and the water surface over it (-Infinity for none). */
  const tops = (x: number, z: number): { ground: number; water: number } => {
    let ground = -Infinity, water = -Infinity;
    for (const face of byCell.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []) {
      if (face.y <= (face.water ? water : ground)) continue;
      if (!inside(face.tri.map((p) => [p[0], p[2]] as const), x, z)) continue;
      if (face.water) water = face.y; else ground = face.y;
    }
    return { ground, water };
  };
  /** Whether (x, z) lies in a quadrant a cut or a fillet shapes, whose walls follow no line of the lattice. */
  const shaped = (x: number, z: number): boolean => {
    const fx = x - origin.x, fz = z - origin.z;
    const t = state.cells[Math.floor(fz)]?.[Math.floor(fx)]?.terrain;
    if (!t?.corners) return false;
    return !!t.patchOnly || t.corners[(fz % 1 >= 0.5 ? 2 : 0) + (fx % 1 >= 0.5 ? 1 : 0)] !== 'square';
  };
  const faults: WallFault[] = [];
  const note = (fault: WallFault): void => {
    const last = faults[faults.length - 1];
    const joins = last && last.what === fault.what && last.axis === fault.axis && last.at === fault.at && last.along === fault.along;
    if (joins && Math.abs(last.to - fault.from) < EPS) last.to = fault.to;
    else faults.push(fault);
  };
  for (const axis of ['x', 'z'] as const) {
    const [cells, across] = axis === 'x' ? [width, height] : [height, width];
    const base = axis === 'x' ? origin.x : origin.z, baseAlong = axis === 'x' ? origin.z : origin.x;
    for (let k = 4; k <= (cells - 1) * 4; k++) {
      const plane = base + k / 4;
      const here = upright[axis].filter((face) => Math.abs(face.at - plane) <= SHEET);
      for (let j = 8; j < (across - 1) * 8; j++) {
        const along = baseAlong + (j + 0.5) / 8;
        const xz = (d: number): [number, number] => (axis === 'x' ? [plane + d, along] : [along, plane + d]);
        if (shaped(...xz(-0.125)) || shaped(...xz(0.125))) continue;
        const a = tops(...xz(-0.125)), b = tops(...xz(0.125));
        const lo = Math.min(a.ground, b.ground), hi = Math.max(a.ground, b.ground);
        const surface = (a.ground <= b.ground ? a : b).water;
        const wet = surface > GROUND_SLAB_Y + EPS ? surface : -Infinity;
        const faces = here.filter((face) => face.tri.some((p) => p[1] > lo + EPS));
        if (hi - lo < EPS && faces.length === 0) continue;
        const where = { axis, at: k / 4, along: (j + 0.5) / 8 };
        const ceiling = Math.max(hi, ...faces.flatMap((face) => face.tri.map((p) => p[1])));
        for (let h = Math.floor(lo / STEP) * STEP + STEP / 2; h < ceiling; h += STEP) {
          if (h < lo + SLIGHT) continue;
          const span = { from: h - STEP / 2, to: h + STEP / 2 };
          const cover = faces.filter((face) => inside(face.tri.map((p) => [axis === 'x' ? p[2] : p[0], p[1]] as const), along, h));
          const solid = cover.filter((face) => Math.abs(face.at - plane) <= NEAR && face.kind !== 'fall');
          if (h > hi - SLIGHT) {
            if (h > hi + SLIGHT && solid.length) note({ what: 'hanging', ...where, ...span });
            continue;
          }
          const lit = solid.filter((face) => face.kind !== 'under').length, under = solid.length - lit;
          const sheet = cover.some((face) => face.kind === 'fall');
          if (!solid.length) note({ what: 'hole', ...where, ...span });
          else if (h < wet) { if (!under) note({ what: 'bare under water', ...where, ...span }); }
          else if (!sheet && (under || !lit)) note({ what: 'under in air', ...where, ...span });
          if (solid.filter((face) => face.kind === 'solid').length > 1) note({ what: 'doubled', ...where, ...span });
          const covered = solid.filter((face) => face.kind !== 'under'), covers = solid.filter((face) => face.kind === 'under');
          if (covers.length && covered.some((wall) => !covers.some((face) => Math.abs(face.at - wall.at) < EPS))) note({ what: 'under off its wall', ...where, ...span });
        }
      }
    }
  }
  return faults;
}

/** Faults as short lines, the same fault on neighbouring points of one wall joined. */
export function faultLines(faults: readonly WallFault[]): string[] {
  const groups = new Map<string, number[]>();
  for (const f of faults) {
    const key = `${f.what} on ${f.axis}=${f.at} from ${f.from.toFixed(3)} to ${f.to.toFixed(3)}`;
    const list = groups.get(key) ?? [];
    list.push(f.along);
    groups.set(key, list);
  }
  return [...groups].map(([key, along]) => `${key} along ${Math.min(...along).toFixed(4)}..${Math.max(...along).toFixed(4)} (${along.length})`);
}

export interface StepFault {
  /** As a wall fault's, read at one point of a level face's edge. */
  what: 'hole' | 'hanging' | 'under in air' | 'bare under water';
  /** The point, in world units, and the heights the fault spans. */
  x: number; z: number; from: number; to: number;
}

/** Every fault of the steps of `meshes`, whichever way a wall runs: along every edge of every level
 *  face of the ground, where the ground just outside the edge lies lower, upright faces through the
 *  edge close the step, lit above a raised water surface and of the ground under water below it; and
 *  no upright face stands above the ground on both of its sides. Read from the faces alone, so it
 *  follows a cut's bevel or arc as it follows a straight side. */
export function stepFaults(meshes: TerrainMeshes): StepFault[] {
  type Level = { tri: Tri; y: number; water: boolean };
  type Upright = { tri: Tri; kind: Opaque | 'fall'; p: readonly [number, number]; d: readonly [number, number] };
  const level: Level[] = [], upright: Upright[] = [];
  for (const kind of ['solid', 'ground', 'under', 'water', 'fall'] as const) {
    for (const tri of triangles(meshes[kind])) {
      const ys = tri.map((p) => p[1]);
      if (Math.max(...ys) - Math.min(...ys) < EPS) { if (kind !== 'fall') level.push({ tri, y: ys[0]!, water: kind === 'water' }); continue; }
      if (kind === 'water') continue;
      // An upright face's corners lie on one line seen from above: the two furthest apart give it.
      let far: [P3, P3] = [tri[0], tri[1]], reach = -1;
      for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[0], tri[2]]] as const) {
        const span = Math.hypot(b[0] - a[0], b[2] - a[2]);
        if (span > reach) { reach = span; far = [a, b]; }
      }
      if (reach < EPS) continue;
      const d = [(far[1][0] - far[0][0]) / reach, (far[1][2] - far[0][2]) / reach] as const;
      if (tri.some((p) => Math.abs((p[0] - far[0][0]) * d[1] - (p[2] - far[0][2]) * d[0]) > 1e-4)) continue;
      upright.push({ tri, kind, p: [far[0][0], far[0][2]], d });
    }
  }
  const cellsOf = (xs: number[], zs: number[], pad: number): string[] => {
    const out: string[] = [];
    for (let cx = Math.floor(Math.min(...xs) - pad); cx <= Math.floor(Math.max(...xs) + pad); cx++) {
      for (let cz = Math.floor(Math.min(...zs) - pad); cz <= Math.floor(Math.max(...zs) + pad); cz++) out.push(`${cx},${cz}`);
    }
    return out;
  };
  const levelBy = new Map<string, Level[]>(), uprightBy = new Map<string, Upright[]>();
  const file = <T>(map: Map<string, T[]>, keys: string[], item: T): void => {
    for (const key of keys) { const list = map.get(key); if (list) list.push(item); else map.set(key, [item]); }
  };
  for (const face of level) file(levelBy, cellsOf(face.tri.map((p) => p[0]), face.tri.map((p) => p[2]), EPS), face);
  for (const face of upright) file(uprightBy, cellsOf(face.tri.map((p) => p[0]), face.tri.map((p) => p[2]), SHEET), face);
  const tops = (x: number, z: number): { ground: number; water: number } => {
    let ground = -Infinity, water = -Infinity;
    for (const face of levelBy.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []) {
      if (face.y <= (face.water ? water : ground)) continue;
      if (!inside(face.tri.map((p) => [p[0], p[2]] as const), x, z)) continue;
      if (face.water) water = face.y; else ground = face.y;
    }
    return { ground, water };
  };
  /** The upright faces through (x, z) at height `h`, within `near` of it. */
  const through = (x: number, z: number, h: number, near: number): Upright[] => (uprightBy.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []).filter((face) => {
    const rx = x - face.p[0], rz = z - face.p[1];
    if (Math.abs(rx * face.d[1] - rz * face.d[0]) > near) return false;
    const along = rx * face.d[0] + rz * face.d[1];
    return inside(face.tri.map((p) => [(p[0] - face.p[0]) * face.d[0] + (p[2] - face.p[1]) * face.d[1], p[1]] as const), along, h);
  });
  const faults = new Map<string, StepFault>();
  const note = (what: StepFault['what'], x: number, z: number, h: number): void => {
    const key = `${what} ${x.toFixed(2)},${z.toFixed(2)}`, held = faults.get(key);
    if (held) { held.from = Math.min(held.from, h - STEP / 2); held.to = Math.max(held.to, h + STEP / 2); }
    else faults.set(key, { what, x, z, from: h - STEP / 2, to: h + STEP / 2 });
  };
  for (const face of level) {
    if (face.water) continue;
    const [a, b, c] = face.tri;
    for (const [p, q, other] of [[a, b, c], [b, c, a], [c, a, b]] as const) {
      const ex = q[0] - p[0], ez = q[2] - p[2], len = Math.hypot(ex, ez);
      if (len < 0.02) continue;
      // The edge's normal, turned away from the face's third corner.
      let nx = -ez / len, nz = ex / len;
      if (nx * (other[0] - p[0]) + nz * (other[2] - p[2]) > 0) { nx = -nx; nz = -nz; }
      for (const t of [0.25, 0.5, 0.75]) {
        const x = p[0] + ex * t, z = p[2] + ez * t;
        const out = tops(x + nx * 0.02, z + nz * 0.02);
        if (out.ground === -Infinity || out.ground > face.y - SLIGHT) continue;
        // Another level face over this edge hides the step: the slab under a mountain's foot.
        if (tops(x - nx * 0.02, z - nz * 0.02).ground > face.y + EPS) continue;
        const wet = out.water > GROUND_SLAB_Y + EPS ? out.water : -Infinity;
        for (let h = Math.floor(out.ground / STEP) * STEP + STEP / 2; h < face.y - SLIGHT; h += STEP) {
          if (h < out.ground + SLIGHT) continue;
          const cover = through(x, z, h, SHEET);
          const solid = cover.filter((wall) => wall.kind !== 'fall' && through(x, z, h, NEAR).includes(wall));
          const lit = solid.filter((wall) => wall.kind !== 'under').length, under = solid.length - lit;
          if (!solid.length) note('hole', x, z, h);
          else if (h < wet) { if (!under) note('bare under water', x, z, h); }
          else if (!cover.some((wall) => wall.kind === 'fall') && (under || !lit)) note('under in air', x, z, h);
        }
      }
    }
  }
  for (const wall of upright) {
    if (wall.kind === 'fall') continue;
    const x = (wall.tri[0][0] + wall.tri[1][0] + wall.tri[2][0]) / 3, z = (wall.tri[0][2] + wall.tri[1][2] + wall.tri[2][2]) / 3;
    const h = (wall.tri[0][1] + wall.tri[1][1] + wall.tri[2][1]) / 3;
    const nx = -wall.d[1] * 0.04, nz = wall.d[0] * 0.04;
    const sides = [tops(x + nx, z + nz).ground, tops(x - nx, z - nz).ground];
    if (sides.every((top) => top !== -Infinity) && Math.max(...sides) < h - SLIGHT) note('hanging', x, z, h);
  }
  return [...faults.values()];
}

/** Step faults as short lines, in cells from the fixture's own corner (three cells in from the map's). */
export function stepLines(state: GridState, faults: readonly StepFault[]): string[] {
  const { width, height } = state.template;
  const origin = cellCornerWorld(3, 3, width, height, TERRAIN_GRID);
  return faults.map((f) => `${f.what} at ${(f.x - origin.x).toFixed(2)},${(f.z - origin.z).toFixed(2)} from ${f.from.toFixed(3)} to ${f.to.toFixed(3)}`).sort();
}
