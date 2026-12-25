/**
 * A fixed winner where two faces lie in one plane. Faces in one plane come out of the depth test in
 * whichever order their depths round, and that order changes with every camera move. A face that
 * should show over another in its plane carries a rank, and the vertex shader brings it toward the
 * camera along its own line of sight: the same face wins from every camera, no fragment writes its
 * own depth, and no point moves on screen.
 *
 * The rasteriser places vertices on a sub-pixel grid, so two faces in one plane with different
 * corners differ in depth by a share of what the plane's depth changes over one pixel, which grows as
 * the plane turns edge-on. A rank is therefore worth a share of the view depth times the tangent of
 * the angle between the line of sight and the face's normal, as a polygon offset's factor is, plus a
 * few steps of the depth buffer, as its units are.
 */
import * as THREE from 'three';

/** The share of its view depth one rank brings a face toward the camera, per unit of that tangent:
 *  a pixel's depth change in a view 5200 px high, so past a sixteenth of a pixel, the grid the
 *  rasteriser may place vertices on, in every view at least 330 px high. */
const RANK_SLOPE = 2e-4;

/** The tangent the slope share stops growing at (83 degrees off the normal), where a face is a sliver. */
const GRAZE_MAX = 8;

/** The depth one rank adds on a face seen square on, in normalised device depth: four steps of a
 *  24-bit buffer. */
const RANK_DEPTH = 4 * 2 ** -23;

/** The highest rank a face carries; a model stacks few faces in one plane. */
const RANK_MAX = 7;

/** Planes nearer than this are one plane: normals to a hundredth, offsets to a thousandth of a world unit. */
const NORMAL_GRAIN = 100;
const OFFSET_GRAIN = 1000;

/** The rank of every water face: over the bank wall or the wall behind a fall that lies in its
 *  plane, whichever way either is turned. */
export const WATER_RANK = 2;

/** The rank of the ground under water: over the lit wall it covers in that wall's plane (a bank under
 *  a pool's surface, the cliff behind a waterfall on a cliff's face), under the water. */
export const UNDER_RANK = 1;

/** World units two faces in one plane overlap by before they count as overlapping; faces that only share an edge do not. */
const OVERLAP_SLACK = 1e-4;

/** A face in its plane: its corners along the plane's two widest axes, their bounds, and its rank. */
interface PlaneFace {
  x: [number, number, number]; y: [number, number, number];
  x0: number; x1: number; y0: number; y1: number;
  rank: number;
}

/** Whether the bounds of `p` and `q` meet. Faces whose bounds do not are apart along an edge of one
 *  of them (two disjoint triangles in a plane are parted by the line of one of their edges), so this
 *  answers for them without `overlap`'s edge tests. */
const boundsMeet = (p: PlaneFace, q: PlaneFace): boolean => p.x0 <= q.x1 && q.x0 <= p.x1 && p.y0 <= q.y1 && q.y0 <= p.y1;

/** Whether every corner of `other` lies on or outside one edge of `face`, whichever way `face` winds. */
function apartAlongAnEdge(face: PlaneFace, other: PlaneFace): boolean {
  const turn = (face.x[1] - face.x[0]) * (face.y[2] - face.y[0]) - (face.y[1] - face.y[0]) * (face.x[2] - face.x[0]) >= 0 ? 1 : -1;
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const ex = face.x[j]! - face.x[i]!, ey = face.y[j]! - face.y[i]!;
    const reach = OVERLAP_SLACK * Math.hypot(ex, ey);
    let outside = true;
    for (let k = 0; k < 3 && outside; k++) {
      if (turn * (ex * (other.y[k]! - face.y[i]!) - ey * (other.x[k]! - face.x[i]!)) > reach) outside = false;
    }
    if (outside) return true;
  }
  return false;
}

const overlap = (p: PlaneFace, q: PlaneFace): boolean => !apartAlongAnEdge(p, q) && !apartAlongAnEdge(q, p);

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3();

/**
 * Ranks the faces of a model's parts, which are non-indexed and listed in the order they were
 * authored: a face that overlaps an earlier part's face in its plane, turned the same way, takes the
 * rank over it, so a panel laid on a wall shows over the wall. Every part gets an `aDepthRank`
 * attribute. Faces of one part never outrank each other.
 */
export function rankFaces(parts: readonly THREE.BufferGeometry[]): void {
  // A plane is its facing (the normal's three rounded parts, each shifted into a byte) and its offset's
  // rounding (an even key) or floor (an odd one).
  const planes = new Map<number, Map<number, PlaneFace[]>>();
  for (const part of parts) {
    const position = part.getAttribute('position');
    const ranks = new Uint8Array(position.count);
    const ownFacings: number[] = [], ownKeys: number[] = [], ownFaces: PlaneFace[] = [];
    for (let v = 0; v + 2 < position.count; v += 3) {
      a.fromBufferAttribute(position, v); b.fromBufferAttribute(position, v + 1); c.fromBufferAttribute(position, v + 2);
      n.subVectors(b, a).cross(d.subVectors(c, a));
      if (n.lengthSq() < 1e-16) continue;
      n.normalize();
      const offset = n.dot(a) * OFFSET_GRAIN;
      const facing = (Math.round(n.x * NORMAL_GRAIN) + 128) * 65536 + (Math.round(n.y * NORMAL_GRAIN) + 128) * 256 + Math.round(n.z * NORMAL_GRAIN) + 128;
      // The plane's two widest axes are the two the normal leans on least.
      const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
      const [u, w] = ax >= ay && ax >= az ? ['y', 'z'] as const : ay >= az ? ['x', 'z'] as const : ['x', 'y'] as const;
      const x: [number, number, number] = [a[u], b[u], c[u]], y: [number, number, number] = [a[w], b[w], c[w]];
      const face: PlaneFace = {
        x, y, rank: 0,
        x0: Math.min(x[0], x[1], x[2]), x1: Math.max(x[0], x[1], x[2]), y0: Math.min(y[0], y[1], y[2]), y1: Math.max(y[0], y[1], y[2]),
      };
      // Two offsets within half a grain share their rounding or their floor.
      const round = Math.round(offset) * 2, floor = Math.floor(offset) * 2 + 1;
      const plane = planes.get(facing);
      if (plane) {
        for (const key of [round, floor]) {
          for (const under of plane.get(key) ?? []) {
            if (under.rank >= face.rank && boundsMeet(face, under) && overlap(face, under)) face.rank = Math.min(RANK_MAX, under.rank + 1);
          }
        }
      }
      ranks[v] = ranks[v + 1] = ranks[v + 2] = face.rank;
      ownFacings.push(facing, facing);
      ownKeys.push(round, floor);
      ownFaces.push(face, face);
    }
    for (let i = 0; i < ownFaces.length; i++) {
      let plane = planes.get(ownFacings[i]!);
      if (!plane) planes.set(ownFacings[i]!, plane = new Map());
      const faces = plane.get(ownKeys[i]!);
      if (faces) faces.push(ownFaces[i]!); else plane.set(ownKeys[i]!, [ownFaces[i]!]);
    }
    part.setAttribute('aDepthRank', new THREE.BufferAttribute(ranks, 1));
  }
}

/** The vertex shader lines that give a vertex its rank's depth after `project_vertex`: `rank` is a
 *  GLSL expression for the face's own rank, and a face turned away from the camera stands one lower.
 *  An unlit material's shader computes no normal, so `unlit` reads the geometry's own. */
function rankLines(rank: string, unlit = false): string {
  return [
    '\t{',
    ...(unlit ? ['\t\tvec3 transformedNormal = normalMatrix * normal;'] : []),
    '\t\tfloat rankAway = dot( transformedNormal, mvPosition.xyz );',
    `\t\tfloat rank = ${rank} - step( 0.0, rankAway ) * step( 1e-12, abs( rankAway ) );`,
    '\t\tif ( rank != 0.0 ) {',
    '\t\t\tfloat rankSquare = abs( rankAway ) / max( length( transformedNormal ) * length( mvPosition.xyz ), 1e-9 );',
    `\t\t\tfloat rankGraze = min( sqrt( max( 0.0, 1.0 - rankSquare * rankSquare ) ) / max( rankSquare, 1e-4 ), ${GRAZE_MAX.toFixed(1)} );`,
    `\t\t\tmvPosition.xyz *= 1.0 - rank * ${RANK_SLOPE.toExponential(6)} * rankGraze;`,
    '\t\t\tgl_Position = projectionMatrix * mvPosition;',
    `\t\t\tgl_Position.z -= rank * ${RANK_DEPTH.toExponential(6)} * gl_Position.w;`,
    '\t\t}',
    '\t}',
  ].join('\n');
}

/** Makes a material's vertex shader give every face `rank`, less one on a face turned away from
 *  the camera, so a face turned to the camera shows over one turned away in its plane (two walls back
 *  to back). The geometry's vertex normals are its faces' own. Call from the material's
 *  `onBeforeCompile`, with `unlit` for a material without lighting; the rank is a uniform, so materials
 *  of different ranks share a program. */
export function applyFacingRank(shader: { vertexShader: string; uniforms: Record<string, THREE.IUniform> }, rank = 0, unlit = false): void {
  shader.uniforms.uFaceRank = { value: rank };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float uFaceRank;')
    .replace('#include <project_vertex>', `#include <project_vertex>\n${rankLines('uFaceRank', unlit)}`);
}

/** Makes a material's vertex shader give each vertex its `aDepthRank`, less one on a face turned
 *  away; a geometry without the attribute has rank 0. Call from the material's `onBeforeCompile`. */
export function applyDepthRank(shader: { vertexShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aDepthRank;')
    .replace('#include <project_vertex>', `#include <project_vertex>\n${rankLines('aDepthRank')}`);
}
