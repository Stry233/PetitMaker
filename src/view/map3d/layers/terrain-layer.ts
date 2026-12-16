/**
 * The terrain as per-chunk meshes, rebuilt chunk by chunk when cells change, and the sea frame
 * around the map. Chunks are independent scene objects, so an edit costs only its dirty ring and
 * three's per-mesh frustum culling applies chunk-wise.
 */
import * as THREE from 'three';
import type { GridState, MapTemplate } from '../../../core/model/types';
import { BUCKET_SIZE, bucketCounts } from '../../../core/grid/buckets';
import { chunkKey } from '../../../core/grid/rect';
import { chunkNumberCells, setNumberLabelStyle, drawNumberLabel, NUMERAL_LOOK } from '../../shared/terrain/number-cells';
import { buildChunkTerrain } from '../geometry/terrain/terrain-geometry';
import { buildSeaFrame } from '../geometry/terrain/terrain-ground';
import { chunkNumberQuads } from '../geometry/terrain/passive-geometry';
import type { MeshData } from '../geometry/types';
import { WATER_OPACITY } from '../draw/palette';
import { softenSeaEdge } from '../draw/sea-edge';
import { toGeometry } from '../draw/mesh-upload';
import { UNDER_RANK, WATER_RANK, applyFacingRank } from '../draw/depth-rank';
import { addGridOverlay, addLabelFade, type GridUniforms } from '../draw/grid-drape';

/** One terrain chunk's live scene objects. */
interface TerrainChunk {
  meshes: THREE.Mesh[];
  geometries: THREE.BufferGeometry[];
  numbers: { mesh: THREE.Mesh; tex: THREE.CanvasTexture } | null;
}

/** What the chunks read from the scene that holds them. */
interface TerrainChunksHost {
  readonly scene: THREE.Scene;
  /** The state the mesher consumes: the live map, or its peel view while layers are hidden. */
  meshState(): GridState;
  hiddenLayers(): ReadonlySet<number>;
  /** Whether the layer-number labels are drawn. */
  numbersShown(): boolean;
  readonly gridUniforms: GridUniforms;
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
  private readonly disposables: { dispose(): void }[] = [];

  constructor(private readonly host: TerrainChunksHost) {
    this.opaqueMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    this.wetMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity: WATER_OPACITY, side: THREE.DoubleSide });
    this.underMat.onBeforeCompile = (shader) => applyFacingRank(shader, UNDER_RANK, true);
  }

  /** Drapes the reference grid onto both terrain materials. */
  drape(): void {
    addGridOverlay(this.opaqueMat, this.host.gridUniforms);
    addGridOverlay(this.wetMat, this.host.gridUniforms, WATER_RANK);
  }

  /** Meshes every chunk of `state`, then the sea frame around it. */
  buildAll(state: GridState): void {
    const { cols: chunksX, rows: chunksY } = bucketCounts(state.template.width, state.template.height);
    for (let cy = 0; cy < chunksY; cy++) {
      for (let cx = 0; cx < chunksX; cx++) this.rebuildChunk(cx, cy);
    }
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

  dirtyAll(template: MapTemplate): void {
    const { cols, rows } = bucketCounts(template.width, template.height);
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) this.dirty.add(chunkKey(cx, cy));
    }
  }

  /** Remeshes every dirtied chunk; returns whether there were any. */
  flush(): boolean {
    if (this.dirty.size === 0) return false;
    for (const key of this.dirty) {
      const [cx, cy] = key.split(',').map(Number);
      this.rebuildChunk(cx!, cy!);
    }
    this.dirty.clear();
    return true;
  }

  dispose(): void {
    for (const chunk of this.chunks.values()) {
      for (const geo of chunk.geometries) geo.dispose();
    }
    this.chunks.clear();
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
      if (prev.numbers) {
        scene.remove(prev.numbers.mesh);
        (prev.numbers.mesh.material as THREE.Material).dispose();
        prev.numbers.tex.dispose();
      }
      for (const geo of prev.geometries) geo.dispose();
      this.chunks.delete(key);
    }
    const { solid, ground, water, fall, under } = buildChunkTerrain(this.host.meshState(), cx, cy);
    const entry: TerrainChunk = { meshes: [], geometries: [], numbers: null };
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
    this.attachNumbers(entry, cx, cy);
    if (entry.meshes.length || entry.numbers) this.chunks.set(key, entry);
  }

  /** The chunk's layer-number quads, rebuilt with it so they always drape the current surface.
   *  Built only while their setting is on; a toggle marks every chunk dirty. */
  private attachNumbers(entry: TerrainChunk, cx: number, cy: number): void {
    if (!this.host.numbersShown()) return;
    const quads = chunkNumberQuads(this.host.meshState(), cx, cy, this.host.hiddenLayers());
    if (!quads.positions.length) return;
    const canvas = this.paintNumberAtlas(cx, cy);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(quads.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(quads.uvs, 2));
    geo.setIndex(quads.index);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    addLabelFade(mat, this.host.gridUniforms.uGridPixelRatio); // smooth density LOD, the same window the draped grid fades on
    const mesh = new THREE.Mesh(geo, mat);
    this.host.scene.add(mesh);
    entry.numbers = { mesh, tex };
    entry.geometries.push(geo);
  }

  /** The chunk's label atlas: each cell's elevation drawn into its own slot, mirroring the 2D
   *  number raster's look (bold white on a dark outline). */
  private paintNumberAtlas(cx: number, cy: number): HTMLCanvasElement {
    // One 64px slot per cell — the label repeats the 2D raster exactly: bold
    // 14px monospace, bottom-left corner, white over a black outline.
    const SLOT = 64;
    const canvas = document.createElement('canvas');
    canvas.width = BUCKET_SIZE * SLOT;
    canvas.height = BUCKET_SIZE * SLOT;
    const ctx2d = canvas.getContext('2d')!;
    setNumberLabelStyle(ctx2d);
    for (const { x, y, label } of chunkNumberCells(this.host.meshState(), cx, cy, this.host.hiddenLayers())) {
      const px = (x - cx * BUCKET_SIZE) * SLOT + NUMERAL_LOOK.inset;
      const py = (y - cy * BUCKET_SIZE) * SLOT + SLOT - NUMERAL_LOOK.inset;
      drawNumberLabel(ctx2d, label, px, py);
    }
    return canvas;
  }
}
