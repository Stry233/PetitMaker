/**
 * The ground and sea every cell stands on, as mesh data: the land slab cut by the riverbed with its
 * shoreline skirt, a sea cell's surface over its floor, and the sea strips that complete the map
 * frame. No three.js.
 */
import type { GridState } from '../../../../core/model/types';
import { GRASS_ZONE, type CellZone } from '../../../../core/game/zones';
import { rimGrassQuarters } from '../../../../core/model/planet/shore';
import { getCell } from '../../../../core/model/grid-model';
import { mapFrame } from '../../../../core/grid/map-chunks';
import { GROUND_SLAB_Y, SEA_Y, cellCornerWorld, zoneSurface } from '../coords';
import { DEEP_WATER, zoneColor, waterColor } from '../../draw/palette';
import type { TerrainMeshes } from '../types';
import { emptyMesh, pushPolyTop, quad } from '../mesh-emit';
import { PLACEMENT_GRID } from '../../../../core/game/profile';
import type { CellAt, Region } from './terrain-geometry';

const SLAB = GROUND_SLAB_Y; // land-slab top height (shared: object placement stands on it)
const GROUND_BOTTOM = -0.4; // shoreline skirt depth — gives the coast underground body
const SEA_FLOOR = -0.28;    // opaque deep-sea floor → the sea reads as having volume/thickness

/** Four sea strips complete the reference grid without adding cells to the saved map. */
export function buildSeaFrame(state: GridState): Pick<TerrainMeshes, 'ground' | 'water'> {
  const { width, height } = state.template;
  const frame = mapFrame(state.template);
  const ground = emptyMesh(), water = emptyMesh();
  if (!state.template.chunkGrid) return { ground, water };
  const left = frame.x, top = frame.y;
  const right = frame.x + frame.width, bottom = frame.y + frame.height;
  const wc = waterColor();
  const origin = cellCornerWorld(0, 0, width, height, PLACEMENT_GRID);
  const strip = (x0: number, y0: number, x1: number, y1: number): void => {
    if (x1 <= x0 || y1 <= y0) return;
    const l = x0 + origin.x, r = x1 + origin.x, t = y0 + origin.z, b = y1 + origin.z;
    quad(water, [[l, SEA_Y, t], [l, SEA_Y, b], [r, SEA_Y, b], [r, SEA_Y, t]], wc);
    quad(ground, [[l, SEA_FLOOR, b], [l, SEA_FLOOR, t], [r, SEA_FLOOR, t], [r, SEA_FLOOR, b]], DEEP_WATER);
  };
  strip(left, top, right, 0);
  strip(left, height, right, bottom);
  strip(left, 0, 0, height);
  strip(width, 0, right, height);
  return { ground, water };
}

/** Whether the cell at (nx, ny) is sea or off the map. */
function voidAt(state: GridState, nx: number, ny: number): boolean {
  const c = getCell(state.cells, nx, ny);
  return !c || zoneSurface(c.zone) === 'sea';
}

/** The land slab of a cell, cut by the riverbed where ground water runs, with an underground skirt
 *  on its void-facing sides. */
export function emitLand(r: Region, zone: CellZone, at: CellAt): void {
  const { state, ground, riverbed } = r;
  const { x, y, gx0, gz0 } = at;
  const gx1 = gx0 + 1, gz1 = gz0 + 1;
  const zc = zoneColor(zone);
  const pieces = riverbed.pieces(x, y);
  const grassQuarters = pieces ? 0 : rimGrassQuarters((cx, cy) => getCell(state.cells, cx, cy)?.zone, x, y);
  if (grassQuarters !== 0) {
    // A rim cell's quarters that grass reaches are laid in the grass's colour, the rest in its own.
    const gc = zoneColor(GRASS_ZONE);
    for (let q = 0; q < 4; q++) {
      const qx0 = gx0 + (q & 1) / 2, qz0 = gz0 + (q >> 1) / 2, qx1 = qx0 + 0.5, qz1 = qz0 + 0.5;
      quad(ground, [[qx0, SLAB, qz0], [qx0, SLAB, qz1], [qx1, SLAB, qz1], [qx1, SLAB, qz0]], grassQuarters & (1 << q) ? gc : zc);
    }
  } else if (!pieces) {
    quad(ground, [[gx0, SLAB, gz0], [gx0, SLAB, gz1], [gx1, SLAB, gz1], [gx1, SLAB, gz0]], zc);
  } else for (const piece of pieces) {
    const wet = piece.y < SLAB;
    const floor = wet ? SEA_FLOOR : SLAB;
    pushPolyTop(ground, piece.poly, floor, wet ? DEEP_WATER : zc);
    if (!wet) continue;
    for (let i = 0; i < piece.poly.length; i++) {
      const a = piece.poly[i]!, b = piece.poly[(i + 1) % piece.poly.length]!;
      const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
      if (length < 1e-8) continue;
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const nx = dz / length * 1e-5, nz = -dx / length * 1e-5;
      const right = riverbed.submergedAt(mx + nx, mz + nz), left = riverbed.submergedAt(mx - nx, mz - nz);
      if (left === right) continue;
      const [p, q] = left ? [a, b] : [b, a];
      quad(ground, [[p[0], floor, p[1]], [q[0], floor, q[1]], [q[0], SLAB, q[1]], [p[0], SLAB, p[1]]], zc);
    }
  }
  // Underground skirt where land meets the sea (or the map edge): a solid wall down to
  // GROUND_BOTTOM so the shoreline has body and the transition to void hides the edge at grazing
  // camera angles. Only the exposed (void-facing) sides.
  if (voidAt(state, x - 1, y)) quad(ground, [[gx0, GROUND_BOTTOM, gz1], [gx0, GROUND_BOTTOM, gz0], [gx0, SLAB, gz0], [gx0, SLAB, gz1]], zc);
  if (voidAt(state, x + 1, y)) quad(ground, [[gx1, GROUND_BOTTOM, gz0], [gx1, GROUND_BOTTOM, gz1], [gx1, SLAB, gz1], [gx1, SLAB, gz0]], zc);
  if (voidAt(state, x, y - 1)) quad(ground, [[gx0, GROUND_BOTTOM, gz0], [gx1, GROUND_BOTTOM, gz0], [gx1, SLAB, gz0], [gx0, SLAB, gz0]], zc);
  if (voidAt(state, x, y + 1)) quad(ground, [[gx1, GROUND_BOTTOM, gz1], [gx0, GROUND_BOTTOM, gz1], [gx0, SLAB, gz1], [gx1, SLAB, gz1]], zc);
}

/** Whether (nx, ny) lies outside the map frame. */
function outsideFrame(frame: Region['frame'], nx: number, ny: number): boolean {
  return nx < frame.x || ny < frame.y || nx >= frame.x + frame.width || ny >= frame.y + frame.height;
}

/** A sea cell: a translucent surface over an opaque deep floor, so the sea has visible volume
 *  rather than a paper-thin sheet, and translucent walls floor to surface at the map frame. */
export function emitSea(r: Region, at: CellAt): void {
  const { ground, water, frame } = r;
  const { x, y, gx0, gz0 } = at;
  const gx1 = gx0 + 1, gz1 = gz0 + 1;
  const wc = waterColor();
  quad(water, [[gx0, SEA_Y, gz0], [gx0, SEA_Y, gz1], [gx1, SEA_Y, gz1], [gx1, SEA_Y, gz0]], wc);
  quad(ground, [[gx0, SEA_FLOOR, gz1], [gx0, SEA_FLOOR, gz0], [gx1, SEA_FLOOR, gz0], [gx1, SEA_FLOOR, gz1]], DEEP_WATER);
  if (outsideFrame(frame, x - 1, y)) quad(water, [[gx0, SEA_FLOOR, gz1], [gx0, SEA_FLOOR, gz0], [gx0, SEA_Y, gz0], [gx0, SEA_Y, gz1]], wc);
  if (outsideFrame(frame, x + 1, y)) quad(water, [[gx1, SEA_FLOOR, gz0], [gx1, SEA_FLOOR, gz1], [gx1, SEA_Y, gz1], [gx1, SEA_Y, gz0]], wc);
  if (outsideFrame(frame, x, y - 1)) quad(water, [[gx0, SEA_FLOOR, gz0], [gx1, SEA_FLOOR, gz0], [gx1, SEA_Y, gz0], [gx0, SEA_Y, gz0]], wc);
  if (outsideFrame(frame, x, y + 1)) quad(water, [[gx1, SEA_FLOOR, gz1], [gx0, SEA_FLOOR, gz1], [gx0, SEA_Y, gz1], [gx1, SEA_Y, gz1]], wc);
}
