/*
 * The plan-notes layer in the 3D view: zone washes as surface-draped decals
 * with a dashed outline riding each cell's own top, route arrows draped per sample, and text as
 * camera-facing captions. A ruler's count lies in the map plane and keeps the 2D view's size on
 * screen at every distance (`fitLabels`); its line follows the map's perspective.
 *
 * Per ask only the notes whose note, selection, draft state or label changed are rebuilt (the
 * legend's own pattern: geometries disposed, materials and textures cached by role); another map,
 * ink scale or a dropped bake rebuilds every note. Notes are re-draped with the terrain flush — heights are baked into the vertices, so
 * ground that moved under a note must re-drape it, exactly as the buildable region does. A flush
 * re-drapes only the notes whose geometry lies over a remeshed chunk, moving each rebuilt part's
 * geometry into the object already standing: three breaks equal-order draw ties by object id, so
 * keeping the objects keeps the draw order a whole rebuild gives. Selection outlines follow the
 * same terrain geometry; endpoint controls use the active projection.
 */
import * as THREE from 'three';
import type { GridState } from '../../../core/model/types';
import { zoneGrid, type AnnotationsState, type MapAnnotation } from '../../../core/model/annotation/annotations';
import { annotationInkScale } from '../../../core/model/annotation/text-metrics';
import type { AnnotationDrawBase } from '../../shared/annotation/draw-options';
import { cellEdges, edgeRulers, rulerSpan, type RulerSpan } from '../../../core/model/annotation/dimensions';
import { cellCornerWorld } from '../geometry/coords';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { bucketSpan } from '../../../core/grid/buckets';
import { NoteMaterials } from './note-materials';
import {
  INK_3D_BOOST, buildChip, buildRoute, buildRuler, buildZone, buildZoneLabel, fitRulerBadge, rulerBadgeAnchor, rulerCellPixels3D, type NoteSink,
} from './note-builders';

/** The ink scale a 3D notes layer draws `state`'s notes at, in cells. */
export function noteInk3D(state: GridState): number {
  return annotationInkScale(state.template) * INK_3D_BOOST;
}

export interface AnnotationLayer3DOpts extends AnnotationDrawBase {
  /** Transient length readouts, a region frame's, drawn as the notes' rulers are. */
  readouts?: readonly RulerSpan[];
}

/** What a note's parts were built from: a note is rebuilt when any of it changes. */
interface NoteSig {
  ref: MapAnnotation | readonly RulerSpan[];
  selected: boolean;
  draft: boolean;
  label: string;
  dimensions: boolean;
}

const sameSig = (a: NoteSig | undefined, b: NoteSig): boolean => a !== undefined
  && a.ref === b.ref && a.selected === b.selected && a.draft === b.draft && a.label === b.label && a.dimensions === b.dimensions;

/** One note's parts in creation order, the world-plane box its geometry covers, the label rasters
 *  it uses and what it was built from. */
interface NoteParts {
  parts: THREE.Object3D[];
  minX: number; minZ: number; maxX: number; maxZ: number;
  textures: Set<string>;
  sig?: NoteSig;
}

/** How far past a note's own geometry its drape reads the ground, in world units (one cell). */
const DRAPE_REACH = 1;

const emptyParts = (): NoteParts => ({ parts: [], minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity, textures: new Set() });

/** The box `parts` gains from `o`: every vertex of a ribbon or decal, a label's own extent. */
function cover(parts: NoteParts, o: THREE.Object3D): void {
  const take = (x: number, z: number): void => {
    if (x < parts.minX) parts.minX = x;
    if (x > parts.maxX) parts.maxX = x;
    if (z < parts.minZ) parts.minZ = z;
    if (z > parts.maxZ) parts.maxZ = z;
  };
  const geometry = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
  if ((o as THREE.Sprite).isSprite || geometry?.type === 'PlaneGeometry') {
    const half = Math.max(o.scale.x, o.scale.y, ...(geometry?.type === 'PlaneGeometry'
      ? [(geometry as THREE.PlaneGeometry).parameters.width, (geometry as THREE.PlaneGeometry).parameters.height] : [])) / 2;
    take(o.position.x - half, o.position.z - half);
    take(o.position.x + half, o.position.z + half);
    return;
  }
  const position = geometry?.getAttribute('position');
  if (!position) return;
  for (let i = 0; i < position.count; i++) take(position.getX(i), position.getZ(i));
}

/** Whether `next` is `old` rebuilt over other ground: the same kind of object, material and order. */
function sameShape(old: readonly THREE.Object3D[], next: readonly THREE.Object3D[]): boolean {
  return old.length === next.length && old.every((o, i) => {
    const n = next[i]!;
    return o.type === n.type && o.renderOrder === n.renderOrder
      && (o as THREE.Mesh).material === (n as THREE.Mesh).material;
  });
}

/** The screen box, in css px, that a count plate lying in the map covers, or null behind the camera. */
function plateBox(
  plate: THREE.Mesh, camera: THREE.PerspectiveCamera, rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number; w: number; h: number } | null {
  if (plate.position.clone().applyMatrix4(camera.matrixWorldInverse).z >= -camera.near) return null;
  plate.updateMatrixWorld();
  const { width, height } = (plate.geometry as THREE.PlaneGeometry).parameters;
  const xs: number[] = [], ys: number[] = [];
  for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const p = new THREE.Vector3((u * width) / 2, (v * height) / 2, 0).applyMatrix4(plate.matrixWorld).project(camera);
    xs.push(rect.left + ((p.x + 1) * rect.width) / 2);
    ys.push(rect.top + ((1 - p.y) * rect.height) / 2);
  }
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export class AnnotationLayer3D {
  readonly group = new THREE.Group();
  /** The materials and label rasters, cached for the layer's life. */
  private readonly mats = new NoteMaterials();
  private labels = new Map<string, THREE.Sprite>();
  /** Each measurement's count plate, by note id, which a press on it picks. */
  private plates = new Map<string, THREE.Mesh>();
  private lastData: AnnotationsState | null = null;
  private lastOpts: AnnotationLayer3DOpts = { draft: null, tagLabel: () => '' };
  /** Each note's parts from the last build, keyed by `noteKey` (the transient readouts under
   *  `readouts`). */
  private notes = new Map<string, NoteParts>();
  /** The map the standing notes are draped over. */
  private lastState: GridState | null = null;
  /** The next ask rebuilds every note: the label rasters were dropped, or a re-drape changed shape. */
  private wholeNext = true;
  /** Where the parts being built go: the standing notes on a build, a scratch map on a re-drape,
   *  whose parts are never added to the group. */
  private building: { notes: Map<string, NoteParts>; standing: boolean } = { notes: this.notes, standing: true };
  private sink: NoteParts | null = null;

  /** The map's ink scale, refreshed per build: one cell is one world unit here, so the shared
   *  cell-unit metrics apply directly. */
  private ink = 1;

  /** Draws the ask. `moved` names the terrain chunks remeshed since the last ask ('all' for every
   *  one), whose standing notes are re-draped. */
  update(state: GridState, data: AnnotationsState | null, opts: AnnotationLayer3DOpts, moved?: ReadonlySet<string> | 'all'): void {
    const ink = noteInk3D(state);
    const visible = data?.visible !== false;
    const whole = this.wholeNext || moved === 'all' || state !== this.lastState || ink !== this.ink || !visible || !this.group.visible;
    this.lastData = data;
    this.lastOpts = opts;
    this.lastState = state;
    this.ink = ink;
    const wanted = this.wantedNotes();
    if (whole) {
      this.wholeNext = false;
      this.clear();
      this.group.visible = visible;
      if (!visible) return;
      this.build(state, null);
      for (const [key, parts] of this.notes) parts.sig = wanted.get(key);
    } else {
      const stale = new Set<string>();
      for (const [key, parts] of this.notes) {
        const sig = wanted.get(key);
        if (sig && sameSig(parts.sig, sig)) continue;
        this.dropNote(key, parts);
        if (sig) stale.add(key);
      }
      for (const key of wanted.keys()) if (!this.notes.has(key)) stale.add(key);
      if (stale.size > 0) this.build(state, stale);
      for (const key of stale) { const parts = this.notes.get(key); if (parts) parts.sig = wanted.get(key); }
    }
    this.releaseUnusedLabels();
    if (!whole && moved) this.refresh(state, moved);
  }

  /** A note's key: its id, a draft's apart from the stored note it edits. */
  private noteKey(n: MapAnnotation): string {
    return n === this.lastOpts.draft ? `draft:${n.id}` : `note:${n.id}`;
  }

  /** What each note of the last ask is built from, by key. */
  private wantedNotes(): Map<string, NoteSig> {
    const opts = this.lastOpts;
    const picked = new Set(opts.selectionIds ?? []);
    const dimensions = opts.zoneDimensions !== false;
    const out = new Map<string, NoteSig>();
    for (const n of [...(this.lastData?.items ?? []), ...(opts.draft ? [opts.draft] : [])]) {
      const label = n.kind === 'zone' ? (n.tag ? opts.tagLabel(n.tag) : '') : n.kind === 'chip' ? opts.tagLabel(n.tag) : '';
      out.set(this.noteKey(n), { ref: n, selected: picked.has(n.id), draft: n === opts.draft, label, dimensions });
    }
    if (opts.readouts) out.set('readouts', { ref: opts.readouts, selected: false, draft: false, label: '', dimensions });
    return out;
  }

  /** Takes one note's parts out of the scene. */
  private dropNote(key: string, note: NoteParts): void {
    for (const o of note.parts) {
      this.group.remove(o);
      if (!(o as THREE.Sprite).isSprite) (o as THREE.Mesh).geometry.dispose();
    }
    for (const [id, sprite] of this.labels) if (note.parts.includes(sprite)) this.labels.delete(id);
    for (const [id, plate] of this.plates) if (note.parts.includes(plate)) this.plates.delete(id);
    this.notes.delete(key);
  }

  /** Frees the label rasters and materials no standing note uses. */
  private releaseUnusedLabels(): void {
    const used = new Set<string>();
    for (const note of this.notes.values()) for (const key of note.textures) used.add(key);
    this.mats.releaseUnused(used);
  }

  /** Builds the parts of the notes `only` names (every note when null) of the last ask, in the one
   *  order a whole build creates them in: zones, routes, then lettering and rulers. */
  private build(state: GridState, only: ReadonlySet<string> | null): void {
    const opts = this.lastOpts;
    const items: MapAnnotation[] = [...(this.lastData?.items ?? [])];
    if (opts.draft) items.push(opts.draft);
    const picked = new Set(opts.selectionIds ?? []);
    const into = (key: string): boolean => {
      if (only && !only.has(key)) return false;
      const { notes } = this.building;
      let parts = notes.get(key);
      if (!parts) { parts = emptyParts(); notes.set(key, parts); }
      this.sink = parts;
      return true;
    };
    // What the builders are handed: where their parts go and what they read of this layer.
    const sink: NoteSink = {
      add: (part) => this.add(part),
      ink: this.ink,
      mats: this.mats,
      useRaster: (key) => { this.sink?.textures.add(key); },
      nameLabel: (id, sprite) => { if (this.building.standing) this.labels.set(id, sprite); },
    };
    items.forEach((n) => { if (n.kind === 'zone' && into(this.noteKey(n))) buildZone(sink, state, n, picked.has(n.id)); });
    items.forEach((n) => { if (n.kind === 'route' && into(this.noteKey(n))) buildRoute(sink, state, n, picked.has(n.id)); });
    items.forEach((n) => {
      if (!into(this.noteKey(n))) return;
      const caption = n.kind === 'zone' ? buildZoneLabel(sink, state, n, n.tag ? opts.tagLabel(n.tag) : '') : null;
      if (n.kind === 'chip') buildChip(sink, state, n, opts.tagLabel(n.tag), picked.has(n.id));
      if (n.kind === 'measure') {
        const plate = buildRuler(sink, state, rulerSpan(n.points, n.flipped), n.color, { selected: picked.has(n.id) });
        if (plate && this.building.standing) this.plates.set(n.id, plate);
      }
      if (n.kind === 'zone' && opts.zoneDimensions !== false && (picked.has(n.id) || n === opts.draft)) {
        const bounds = cellEdges(n.cells, zoneGrid(n));
        if (bounds) for (const span of edgeRulers(bounds)) buildRuler(sink, state, span, n.color, { avoid: caption });
      }
    });
    if (opts.readouts && into('readouts')) for (const span of opts.readouts) buildRuler(sink, state, span, '#ffffff');
    this.sink = null;
  }

  /**
   * Re-drape the last ask over ground that moved, called with the terrain flush. `chunks` names the
   * remeshed buckets: only the notes whose geometry, widened by the drape's reach, meets one of
   * them are rebuilt, and each rebuilt part's geometry moves into the part already standing. A
   * rebuild that comes out in another shape (a part gained or lost) falls back to a whole build, as
   * does a refresh without `chunks`.
   */
  refresh(state: GridState, chunks?: ReadonlySet<string>): void {
    if (!this.lastData && !this.lastOpts.draft && !this.lastOpts.readouts) return;
    if (!chunks || !this.group.visible) { this.wholeNext = true; this.update(state, this.lastData, this.lastOpts); return; }
    const { width, height } = state.template;
    const boxes = [...chunks].map((key) => {
      const [cx, cy] = key.split(',').map(Number);
      const span = bucketSpan(cx!, cy!, width, height);
      const lo = cellCornerWorld(span.x0, span.y0, width, height, TERRAIN_GRID);
      const hi = cellCornerWorld(span.x1, span.y1, width, height, TERRAIN_GRID);
      return { x0: lo.x - DRAPE_REACH, z0: lo.z - DRAPE_REACH, x1: hi.x + DRAPE_REACH, z1: hi.z + DRAPE_REACH };
    });
    const touched = new Set<string>();
    for (const [key, n] of this.notes) {
      if (boxes.some((b) => n.minX <= b.x1 && n.maxX >= b.x0 && n.minZ <= b.z1 && n.maxZ >= b.z0)) touched.add(key);
    }
    if (touched.size === 0) return;
    const fresh = new Map<string, NoteParts>();
    this.building = { notes: fresh, standing: false };
    try {
      this.build(state, touched);
    } finally {
      this.building = { notes: this.notes, standing: true };
    }
    for (const key of touched) {
      if (sameShape(this.notes.get(key)!.parts, fresh.get(key)?.parts ?? [])) continue;
      for (const n of fresh.values()) for (const o of n.parts) if (!(o as THREE.Sprite).isSprite) (o as THREE.Mesh).geometry.dispose();
      this.wholeNext = true;
      this.update(state, this.lastData, this.lastOpts);
      return;
    }
    for (const key of touched) {
      const standing = this.notes.get(key)!;
      const next = fresh.get(key)!;
      next.parts.forEach((n, i) => {
        const o = standing.parts[i]!;
        if (!(o as THREE.Sprite).isSprite) {
          (o as THREE.Mesh).geometry.dispose();
          (o as THREE.Mesh).geometry = (n as THREE.Mesh).geometry;
        }
        o.position.copy(n.position);
        o.scale.copy(n.scale);
        o.rotation.copy(n.rotation);
        o.userData = n.userData;
      });
      this.notes.set(key, { ...next, parts: standing.parts, sig: standing.sig });
    }
  }

  labelBox(
    id: string, camera: THREE.PerspectiveCamera, rect: { left: number; top: number; width: number; height: number },
  ): { x: number; y: number; w: number; h: number } | null {
    const sprite = this.labels.get(id);
    if (!this.group.visible || !sprite) return null;
    const position = sprite.position.clone().applyMatrix4(camera.matrixWorldInverse);
    if (position.z >= -camera.near) return null;
    // Sprite vertices are offset in camera space, with the raster's bottom at center.y = 0.
    const corner = (x: number, y: number) => new THREE.Vector3(
      position.x + (x - sprite.center.x) * sprite.scale.x,
      position.y + (y - sprite.center.y) * sprite.scale.y, position.z,
    ).applyMatrix4(camera.projectionMatrix);
    const lower = corner(0, 0), upper = corner(1, 1);
    return {
      x: rect.left + (lower.x + 1) * rect.width / 2,
      y: rect.top + (1 - upper.y) * rect.height / 2,
      w: (upper.x - lower.x) * rect.width / 2,
      h: (upper.y - lower.y) * rect.height / 2,
    };
  }

  /** Fits every ruler's count to `camera`, drawing into a view `viewHeightPx` css px tall: each
   *  keeps its screen size wherever the camera stands. */
  fitLabels(camera: THREE.PerspectiveCamera, viewHeightPx: number): void {
    const state = this.lastState;
    if (!state || !this.group.visible || !(viewHeightPx > 0)) return;
    const spanPerDistance = (2 * Math.tan((camera.fov * Math.PI) / 360)) / camera.zoom;
    for (const part of this.group.children) {
      const anchor = rulerBadgeAnchor(state, part);
      if (!anchor) continue;
      // One cell is one world unit, so css px a cell is css px per world unit at the anchor.
      fitRulerBadge(state, part, viewHeightPx / (camera.position.distanceTo(anchor) * spanPerDistance));
    }
  }

  /** The cell size, in the ruler's css px, this layer's rulers are drawn for, which a press on one is judged by. */
  rulerCellPixels(): number {
    return rulerCellPixels3D(this.ink);
  }

  pickLabel(x: number, y: number, camera: THREE.PerspectiveCamera, rect: { left: number; top: number; width: number; height: number }): string | null {
    let picked: string | null = null, nearest = -Infinity;
    const consider = (id: string, part: THREE.Object3D, box: { x: number; y: number; w: number; h: number } | null): void => {
      if (!box || x < box.x - 3 || x > box.x + box.w + 3 || y < box.y - 3 || y > box.y + box.h + 3) return;
      const depth = part.position.clone().applyMatrix4(camera.matrixWorldInverse).z;
      if (depth >= nearest) { nearest = depth; picked = id; }
    };
    for (const [id, sprite] of this.labels) consider(id, sprite, this.labelBox(id, camera, rect));
    if (this.group.visible) for (const [id, plate] of this.plates) consider(id, plate, plateBox(plate, camera, rect));
    return picked;
  }

  /** Forget every baked label so the next build rasterises afresh — called once the app's own
   *  fonts land, since a texture baked against the fallback face keeps its shapes forever. */
  dropBakes(): void {
    this.wholeNext = true;
    this.mats.dropRasters();
  }

  dispose(): void {
    this.clear();
    this.mats.dispose();
  }

  /** Geometries are per-build and go; materials and textures stay in their caches. A Sprite is
   *  skipped: every THREE.Sprite draws one module-shared quad, which is nobody's to dispose. */
  private clear(): void {
    this.labels.clear();
    this.plates.clear();
    this.notes.clear();
    this.group.traverse((o) => {
      if ((o as THREE.Sprite).isSprite) return;
      (o as THREE.Mesh).geometry?.dispose();
    });
    this.group.clear();
  }

  /** Draws every part at `strength` of its own opacity: 1 for the notes, less for a note ghost. */
  setStrength(strength: number): void {
    this.mats.setStrength(strength);
  }

  /** A built part joins the note being built, and the group unless it is a re-drape's. */
  private add(o: THREE.Object3D): void {
    if (this.sink) { this.sink.parts.push(o); cover(this.sink, o); }
    if (this.building.standing) this.group.add(o);
  }
}
