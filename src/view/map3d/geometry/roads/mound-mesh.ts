/**
 * Pure mesher of a raised surface's mounds (`RoadMound`): one soft soil mound per cell, a rounded
 * square in plan whose side rises through a quarter round into its flat top, so no edge is sharp.
 * Vertices along the round are shared, and the scene's computed normals shade it smoothly.
 */
import type { RoadMound } from '../../../../config/catalog/road-material';
import { hexToRgb01, type Rgb } from '../../draw/palette';
import type { MeshData } from '../types';

/** Steps through the quarter round from the foot to the top. */
const RIM_STEPS = 5;
/** Steps through each rounded corner in plan. */
const CORNER_STEPS = 4;
/** How far the foot reaches under the ground it stands on, so it meets the terrain without a seam. */
const FOOT_SINK = 0.02;
/** The share of the round, from the foot, that wears the side colour; the rest wears the top's. */
const SIDE_SHARE = 0.6;

/** One ring of the mound in plan around (`cx`, `cz`): a square of half side `half`, corners rounded
 *  to `radius`, its points running from +x towards +z. */
function ring(cx: number, cz: number, half: number, radius: number): [number, number][] {
  const r = Math.max(0, Math.min(radius, half));
  const a = half - r;
  const out: [number, number][] = [];
  const centres: [number, number][] = [[a, a], [-a, a], [-a, -a], [a, -a]];
  centres.forEach(([ox, oz], q) => {
    for (let j = 0; j <= CORNER_STEPS; j++) {
      const phi = (q + j / CORNER_STEPS) * Math.PI / 2;
      out.push([cx + ox + r * Math.cos(phi), cz + oz + r * Math.sin(phi)]);
    }
  });
  return out;
}

/** The colours a mound's top and side are drawn in, decoded once per build. */
export interface MoundLook { mound: RoadMound; top: Rgb; side: Rgb }

export const moundLook = (mound: RoadMound): MoundLook => ({ mound, top: hexToRgb01(mound.top), side: hexToRgb01(mound.side) });

/** Appends the mound of the cell whose north-west corner is (`x`, `z`) in world space, its foot on
 *  the ground at height `y`. */
export function pushMound(m: MeshData, look: MoundLook, x: number, z: number, y: number): void {
  const { height, inset, corner, rim } = look.mound;
  const cx = x + 0.5, cz = z + 0.5;
  const half = 0.5 - inset;
  const rings: { pts: [number, number][]; y: number; col: Rgb }[] = [
    { pts: ring(cx, cz, half, corner), y: y - FOOT_SINK, col: look.side },
  ];
  for (let k = 0; k <= RIM_STEPS; k++) {
    const t = (k / RIM_STEPS) * Math.PI / 2;
    const d = rim * (1 - Math.cos(t));
    rings.push({ pts: ring(cx, cz, half - d, corner - d), y: y + height * Math.sin(t), col: k / RIM_STEPS < SIDE_SHARE ? look.side : look.top });
  }
  const n = rings[0]!.pts.length;
  const base = m.positions.length / 3;
  for (const r of rings) {
    for (const [px, pz] of r.pts) {
      m.positions.push(px, r.y, pz);
      m.colors.push(r.col[0], r.col[1], r.col[2]);
    }
  }
  // Each band between a ring and the one above it, wound to face outward.
  for (let k = 0; k + 1 < rings.length; k++) {
    const lo = base + k * n, hi = lo + n;
    for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n;
      m.index.push(lo + i, hi + i, lo + i2, lo + i2, hi + i, hi + i2);
    }
  }
  // The flat top, fanned from its centre and wound to face up.
  const top = rings[rings.length - 1]!;
  const centre = m.positions.length / 3;
  m.positions.push(cx, top.y, cz);
  m.colors.push(look.top[0], look.top[1], look.top[2]);
  const last = base + (rings.length - 1) * n;
  for (let i = 0; i < n; i++) m.index.push(centre, last + (i + 1) % n, last + i);
}
