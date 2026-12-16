/**
 * Shared data shapes for the 3D preview. These are plain data (no three.js) so
 * the geometry builders stay pure and unit-testable; map-renderer.ts converts them into
 * three.js objects. Keeping the heavy dependency out of the build/* modules is
 * what lets us test the hard logic in jsdom without a GPU.
 */
import type { CategoryId } from '../../../core/model/types';

/** A renderable mesh as flat arrays. positions/colors are xyz / rgb triples
 *  (colors in 0..1). `index` is the triangle index list. `alpha` (one value per
 *  vertex, 0..1) is present only on meshes that fade — the road decal's feather.
 *  `uv` (two per vertex) only on meshes that carry a texture — the road decal's
 *  tile art, where 1 unit is one macro cell so the map repeats per cell. */
export interface MeshData {
  positions: number[];
  colors: number[];
  index: number[];
  alpha?: number[];
  uv?: number[];
}

/** The terrain split by material / animation. */
export interface TerrainMeshes {
  /** Opaque mountain mass (vertex-coloured by elevation). */
  solid: MeshData;
  /** Opaque land slabs + their underground shoreline skirt (vertex-coloured by zone). */
  ground: MeshData;
  /** Translucent still water: surfaces, sea, and the sides of water's own layer. */
  water: MeshData;
  /** Waterfalls' sheets, lip to landing, each one flat face of water. */
  fall: MeshData;
  /** The ground under raised water, its beds and the walls of its basins: unlit, and without the cell lines. */
  under: MeshData;
}

/** Which low-poly proxy an object renders as: the 7 catalog categories plus a
 *  flat 'platform' for off-catalog footprints (a landmark floor). */
export type ArchetypeKey = CategoryId | 'platform';

/** One placed-object instance: a world transform + tint for an InstancedMesh.
 *  scale is applied to the unit-authored archetype geometry; rotationY orients it. */
export interface ObjectInstance {
  x: number; y: number; z: number;        // world position of the footprint centre / base
  rotationY: number;                       // radians
  scaleX: number; scaleY: number; scaleZ: number;
  color: readonly [number, number, number];      // rgb 0..1 — the fallback (category) tint
  /** Icon basename for icon-sprite items; the scene refines `color` to this icon's
   *  dominant colour once it loads. Undefined for colour-bearing items (roads, landmark floors). */
  icon?: string;
}
