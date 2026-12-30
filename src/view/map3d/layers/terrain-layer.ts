/**
 * The terrain as per-chunk meshes, rebuilt chunk by chunk when cells change, and the sea frame
 * around the map. Chunks are independent scene objects, so an edit costs only its dirty ring and
 * three's per-mesh frustum culling applies chunk-wise.
 */
import * as THREE from 'three';
import type { GridState } from '../../../core/model/types';
import { bucketCounts } from '../../../core/grid/buckets';
import { chunkKey } from '../../../core/grid/rect';
import { buildChunkTerrain } from '../geometry/terrain/terrain-geometry';
import { buildSeaFrame } from '../geometry/terrain/terrain-ground';
import type { MeshData } from '../geometry/types';
import { WATER_OPACITY } from '../draw/palette';
import { softenSeaEdge } from '../draw/sea-edge';
import { toGeometry } from '../draw/mesh-upload';
import { UNDER_RANK, WATER_RANK, applyFacingRank } from '../draw/depth-rank';
import { addGridOverlay, type GridUniforms } from '../draw/grid-drape';
import { addLayerTint, type LayerTint } from '../draw/layer-tint';
import { LayerNumbers3D } from './layer-numbers';

/** One terrain chunk's live scene objects. */
interface TerrainChunk {
  meshes: THREE.Mesh[];
  geometries: THREE.BufferGeometry[];
}

/** What the chunks read from the scene that holds them. */
interface TerrainChunksHost {
  readonly scene: THREE.Scene;
  /** The state the mesher consumes: the live map, or its peel view while layers are hidden. */
  meshState(): GridState;
  hiddenLayers(): ReadonlySet<number>;
  /** Whether the layer numbers are drawn. */
  numbersShown(): boolean;
  readonly gridUniforms: GridUniforms;
  readonly layerTint: LayerTint;
  requestRender(): void;
}

export class TerrainLayer3D {
  readonly opaqueMat: THREE.MeshLambertMaterial;
  readonly wetMat: THREE.MeshLambertMaterial;
  /** The ground under raised water: unlit, so a bank under the surface never goes dark, and without the grid.
   *  It lies in the plane of the lit wall it covers and shows over it by its rank. */
  private readonly underMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  /** Chunk keys an edit dirtied; `flush` remeshes them. */
  readonly dirty = new Set<string>();
  private readonly chunks = new Map<string, TerrainChunk>();
  private readonly numbers: LayerNumbers3D;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(private readonly host: TerrainChunksHost) {
    this.opaqueMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    this.wetMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity: WATER_OPACITY, side: THREE.DoubleSide });
    this.underMat.onBeforeCompile = (shader) => applyFacingRank(shader, UNDER_RANK, true);
    this.numbers = new LayerNumbers3D(host.scene, host.requestRender);
  }

  /** Drapes the reference grid onto both terrain materials, and the layers' tints onto the land. */
  drape(): void {
    addGridOverlay(this.opaqueMat, this.host.gridUniforms);
    addLayerTint(this.opaqueMat, this.host.layerTint);
    addGridOverlay(this.wetMat, this.host.gridUniforms, WATER_RANK);
  }

  /** Meshes every chunk of `state`, then the sea frame around it. */
  buildAll(state: GridState): void {
    const { cols: chunksX, rows: chunksY } = bucketCounts(state.template.width, state.template.height);
    for (let cy = 0; cy < chunksY; cy++) {
      for (let cx = 0; cx < chunksX; cx++) this.rebuildChunk(cx, cy);
    }
    this.numbers.groundChanged();
    const sea = buildSeaFrame(state);
    for (const [data, baseMaterial] of [[sea.ground, this.opaqueMat], [sea.water, this.wetMat]] as const) {
      if (!data.positions.length) continue;
      const material = baseMaterial.clone();
      addGridOverlay(material, this.host.gridUniforms, baseMaterial === this.wetMat ? WATER_RANK : 0);
      softenSeaEdge(material, state.template);
      const geometry = toGeometry(data, 'sea frame');
      this.disposables.push(geometry, material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = baseMaterial === this.opaqueMat;
      // Draw the fading seabed before water chunks blend and write their depth.
      if (baseMaterial === this.opaqueMat) mesh.renderOrder = -1;
      this.host.scene.add(mesh);
    }
  }

  /** Remeshes every dirtied chunk; returns whether there were any. */
  flush(): boolean {
    if (this.dirty.size === 0) return false;
    for (const key of this.dirty) {
      const [cx, cy] = key.split(',').map(Number);
      this.rebuildChunk(cx!, cy!);
    }
    this.numbers.groundChanged();
    this.dirty.clear();
    return true;
  }

  /** Shows the numbers on the ground as it stands, or hides them, as their setting asks. */
  drawNumbers(): void {
    if (this.host.numbersShown()) this.numbers.show(this.host.meshState(), this.host.hiddenLayers());
    else this.numbers.hide();
  }

  dispose(): void {
    for (const chunk of this.chunks.values()) {
      for (const geo of chunk.geometries) geo.dispose();
    }
    this.chunks.clear();
    this.numbers.dispose();
    this.opaqueMat.dispose();
    this.wetMat.dispose();
    this.underMat.dispose();
    for (const d of this.disposables) d.dispose();
  }

  /** (Re)meshes one terrain chunk from the mesh state, replacing its previous meshes. */
  private rebuildChunk(cx: number, cy: number): void {
    const { scene } = this.host;
    const key = chunkKey(cx, cy);
    const prev = this.chunks.get(key);
    if (prev) {
      for (const mesh of prev.meshes) scene.remove(mesh);
      for (const geo of prev.geometries) geo.dispose();
      this.chunks.delete(key);
    }
    const { solid, ground, water, fall, under } = buildChunkTerrain(this.host.meshState(), cx, cy);
    const entry: TerrainChunk = { meshes: [], geometries: [] };
    const addOpaque = (data: MeshData) => {
      if (!data.positions.length) return;
      const geo = toGeometry(data, import.meta.env.DEV ? `terrain chunk ${cx},${cy}` : '');
      const mesh = new THREE.Mesh(geo, this.opaqueMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      entry.meshes.push(mesh);
      entry.geometries.push(geo);
    };
    addOpaque(solid);
    addOpaque(ground);
    if (under.positions.length) {
      const geo = toGeometry(under, import.meta.env.DEV ? `under water chunk ${cx},${cy}` : '');
      const mesh = new THREE.Mesh(geo, this.underMat);
      scene.add(mesh);
      entry.meshes.push(mesh);
      entry.geometries.push(geo);
    }
    if (water.positions.length) {
      // Translucent water: no shadow cast/receive (avoids transparency artifacts).
      const geo = toGeometry(water, import.meta.env.DEV ? `water chunk ${cx},${cy}` : '');
      const mesh = new THREE.Mesh(geo, this.wetMat);
      scene.add(mesh);
      entry.meshes.push(mesh);
      entry.geometries.push(geo);
    }
    if (fall.positions.length) {
      // Waterfalls' sheets, apart from the still water so a ghost can lift them alone.
      const geo = toGeometry(fall, import.meta.env.DEV ? `waterfall chunk ${cx},${cy}` : '');
      const mesh = new THREE.Mesh(geo, this.wetMat);
      scene.add(mesh);
      entry.meshes.push(mesh);
      entry.geometries.push(geo);
    }
    if (entry.meshes.length) this.chunks.set(key, entry);
  }
}
