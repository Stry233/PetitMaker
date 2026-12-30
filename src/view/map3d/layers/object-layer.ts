/**
 * The map's objects as instanced meshes: one group per model, deck or archetype key, each with
 * spare capacity and dense slots (`InstanceSlots`), so an edit adds or frees one slot rather than
 * rebuilding a mesh. A trimmed road has no instance here; the road surfaces mesh it.
 *
 * This is where every object becomes a mesh, so it is where models are awaited: an object whose
 * model has not arrived waits, drawn by nothing, and is placed when it lands, never shown as its
 * archetype first.
 *
 * A joining fence's shape comes from the fences around it, so an edit re-places the fences beside
 * every object it adds or removes; a removal names only an id, so the layer keeps where each joining
 * fence it draws stands. A preview (a fence carried or dragged and not yet let go) re-places the
 * fences it touches the same way, and its end puts them back as the map holds them.
 */
import * as THREE from 'three';
import type { GridState, PlacedObject } from '../../../core/model/types';
import type { GlQuality } from '../../../platform/device/device-quality';
import { isCoatingItem, joinFamily } from '../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { getPlacedObjectSize, objectElevation } from '../../../state/objects/object-geometry';
import { joinNeighbourIds, type JoinPreview } from '../../../state/objects/fence-joins';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { iconArt, type IconArt } from '../../../assets/icon-urls';
import { assertFinite } from '../geometry/finite';
import { cellCornerWorld } from '../geometry/coords';
import { InstanceSlots } from '../geometry/objects/instance-slots';
import { objectSlotIds, objectSlotInstances, slotOwner } from '../geometry/objects/object-meshes';
import type { ArchetypeKey, ObjectInstance } from '../geometry/types';
import { ensureFadeRadius } from '../draw/proximity-fade';
import { iconDominantColor } from '../draw/icon-color';
import { archetypeGeometry } from '../models/object-archetypes';
import { deckGeometry, groupModelGeometry } from '../models/build-model';
import { loadModels, missingModels } from '../models/registry';

/** One instanced-object group's live scene state. */
export interface InstanceGroup {
  mesh: THREE.InstancedMesh;
  capacity: number;
  isModel: boolean;
  geo: THREE.BufferGeometry;
  instances: (ObjectInstance | null)[];
  /** An instance matrix changed since the mesh's bounds were last measured. three caches an
   *  instanced mesh's bounding sphere and skips a ray that misses it, so `pick` drops stale bounds. */
  boundsStale: boolean;
}

/** One instance that draws an object: its group, its slot and its canonical transform. */
export interface DrawnSlot { group: InstanceGroup; slot: number; inst: ObjectInstance }

const UP_AXIS = new THREE.Vector3(0, 1, 0);

/** Scratch for composing one instance's transform; three copies it into the instance buffers. */
const scratch = {
  matrix: new THREE.Matrix4(), quat: new THREE.Quaternion(), pos: new THREE.Vector3(), scale: new THREE.Vector3(), color: new THREE.Color(),
};
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/** Composes `inst`'s transform into `out`, at yaw `yaw` and with its ground scale times `across`
 *  and its height times `up` (a tween's frame). */
export function composeInstance(out: THREE.Matrix4, inst: ObjectInstance, yaw = inst.rotationY, across = 1, up = 1): THREE.Matrix4 {
  return out.compose(
    scratch.pos.set(inst.x, inst.y, inst.z),
    scratch.quat.setFromAxisAngle(UP_AXIS, yaw),
    scratch.scale.set(inst.scaleX * across, inst.scaleY * up, inst.scaleZ * across),
  );
}

/** Writes one instance matrix; every write goes through here so the group's bounds go stale. */
export function writeMatrix(group: InstanceGroup, slot: number, m: THREE.Matrix4): void {
  group.mesh.setMatrixAt(slot, m);
  group.mesh.instanceMatrix.needsUpdate = true;
  group.boundsStale = true;
}

/** Writes an instance's canonical transform (and, for a tinted archetype, its colour) into its slot. */
export function writeInstance(group: InstanceGroup, slot: number, inst: ObjectInstance): void {
  if (import.meta.env.DEV) assertFinite(`the object instance in slot ${slot}`, [inst.x, inst.y, inst.z, inst.rotationY, inst.scaleX, inst.scaleY, inst.scaleZ]);
  writeMatrix(group, slot, composeInstance(scratch.matrix, inst));
  if (!group.isModel) {
    group.mesh.setColorAt(slot, scratch.color.setRGB(inst.color[0], inst.color[1], inst.color[2], THREE.SRGBColorSpace));
    group.mesh.instanceColor!.needsUpdate = true;
  }
}

/** What of a fence a join preview adds decides how it and its neighbours are drawn, as a key. */
const drawnAs = (o: PlacedObject): string =>
  `${o.id}|${o.catalogId}|${o.position.x}|${o.position.y}|${o.rotation}|${o.elevation}|${o.spanLength ?? ''}`;

/** A zero-scale matrix hides one instance without disturbing its slot. */
function writeHiddenInstance(group: InstanceGroup, slot: number): void {
  writeMatrix(group, slot, HIDDEN);
}

/**
 * The instanced mesh one group draws with. Every instanced body takes the proximity fade through
 * the two faded materials; ground surfaces keep their floor through their geometry's
 * persistent-ground marker, never through a material of their own.
 */
function makeInstancedMesh(
  key: string, geo: THREE.BufferGeometry, capacity: number, materials: { sharedMat: THREE.Material; modelMat: THREE.Material },
): THREE.InstancedMesh {
  const isModel = key.startsWith('m:') || key.startsWith('d:');
  const mesh = new THREE.InstancedMesh(geo, isModel ? materials.modelMat : materials.sharedMat, capacity);
  // The group key names the mesh in the scene's draw list (`m:<catalogId>` for an item's own model).
  mesh.name = key;
  mesh.count = 0;
  // Instances sit far from the origin but the geometry's bounding sphere is
  // origin-centred; skip frustum culling (≤ a handful of meshes) so whole
  // groups never pop out when the origin leaves the frustum.
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** What the instances read from the scene that holds them. */
interface ObjectInstancesHost {
  readonly scene: THREE.Scene;
  /** The archetype bodies' material, tinted per instance. */
  readonly sharedMat: THREE.Material;
  /** The models' material; their colours are baked into vertices. */
  readonly modelMat: THREE.Material;
  /** The live map. */
  state(): GridState;
  hiddenLayers(): ReadonlySet<number>;
  /** Whether the content view draws object `id`. */
  contentShows(id: string): boolean;
  quality(): GlQuality;
  /** False once the scene stops drawing; an icon tint that lands later is dropped. */
  running(): boolean;
  requestRender(): void;
  /** Objects that waited for their models now stand in the scene. */
  modelsArrived(): void;
}

export class ObjectLayer3D {
  readonly groups = new Map<string, InstanceGroup>();
  private slots = new InstanceSlots();
  private instanced: THREE.InstancedMesh[] = [];
  private roadIds = new Set<string>();
  private elevations = new Map<string, number>();
  /** Objects whose models are on their way, by object id, as the last add described them. */
  private waiting = new Map<string, PlacedObject>();
  /** Every object this layer holds that takes part in fence joins (`joinFamily`), a fence or a fixed
   *  piece fences join, by object id, as the last add described it. */
  private fences = new Map<string, PlacedObject>();
  /** The fences drawn as the current preview would leave them, and what that preview was. */
  private previewed = new Set<string>();
  private previewKey = '';
  private fetchQueued = false;
  private disposed = false;
  private highest = 0;

  constructor(private readonly host: ObjectInstancesHost) {}

  /** Instances every object on the live map, then refines the archetype tints. */
  buildAll(): void {
    for (const obj of this.host.state().objects.values()) this.add(obj);
    this.refineIconColors();
  }

  /** Instances one object into its groups (creating or growing each group's mesh as needed).
   *  Returns true when the object is a road; the caller decides whether the road surfaces rebuild. */
  add(obj: PlacedObject): boolean {
    const item = getCatalogItem(obj.catalogId);
    const isRoad = isCoatingItem(item);
    if (isRoad) this.roadIds.add(obj.id);
    if (joinFamily(item) !== undefined) this.fences.set(obj.id, obj);
    if (missingModels([obj.catalogId]).length > 0) {
      this.waiting.set(obj.id, obj);
      if (!this.fetchQueued) {
        this.fetchQueued = true;
        queueMicrotask(() => this.fetchWaiting());
      }
      return isRoad;
    }
    // A trimmed road has none: the road-trim pass meshes it.
    const state = this.host.state();
    for (const drawn of objectSlotInstances(state, obj)) this.place(drawn.slotId, objectElevation(state, obj), drawn);
    return isRoad;
  }

  /** Starts fetching the models of objects a paused scene will instance when it resumes. */
  prefetch(objs: readonly PlacedObject[]): void {
    const ids = missingModels(objs.map((obj) => obj.catalogId));
    if (ids.length > 0) loadModels(ids).catch(() => {});
  }

  /** Fetches the waiting objects' models in one batch per task (an edit adds its objects one by
   *  one), then places every waiting object whose model is in. A failed fetch leaves its objects
   *  waiting, and the next object that waits asks for theirs again. */
  private fetchWaiting(): void {
    this.fetchQueued = false;
    if (this.disposed) return;
    loadModels(Array.from(this.waiting.values(), (obj) => obj.catalogId)).then(() => this.placeArrived(), (error: unknown) => {
      console.error('[3d] a model failed to load', error);
      this.placeArrived();
    });
  }

  private placeArrived(): void {
    if (this.disposed) return;
    let placed = false;
    for (const [id, obj] of this.waiting) {
      if (missingModels([obj.catalogId]).length > 0) continue;
      this.waiting.delete(id);
      const state = this.host.state();
      for (const drawn of objectSlotInstances(state, obj)) this.place(drawn.slotId, objectElevation(state, obj), drawn);
      placed = true;
    }
    if (placed) this.host.modelsArrived();
  }

  /** Frees one object's instance slots, keeping each group dense (the group's last instance moves
   *  into the hole). Returns true for roads. */
  remove(id: string): boolean {
    const isRoad = this.roadIds.delete(id);
    this.waiting.delete(id);
    this.fences.delete(id);
    this.previewed.delete(id);
    for (const slotId of objectSlotIds(id)) this.free(slotId);
    return isRoad;
  }

  /** Applies one `objects-changed`: its removals, then its additions, then re-places the fences
   *  standing beside any of them, whose joins may have changed. Returns true when a road was among them. */
  applyChange(change: { readonly removed?: readonly string[]; readonly added?: readonly PlacedObject[] }): boolean {
    const state = this.host.state();
    const beside = new Set<string>();
    let roads = false;
    for (const id of change.removed ?? []) {
      const fence = this.fences.get(id);
      if (fence) for (const n of joinNeighbourIds(state, fence)) beside.add(n);
      roads = this.remove(id) || roads;
    }
    for (const obj of change.added ?? []) {
      roads = this.add(obj) || roads;
      for (const n of joinNeighbourIds(state, obj)) beside.add(n);
    }
    for (const obj of change.added ?? []) beside.delete(obj.id);
    this.refresh([...beside]);
    return roads;
  }

  /** Re-resolves the drawn shapes of the joining fences among `ids` from the map as it stands, each
   *  where this layer last placed it; an object still waiting for its model is placed when it lands. */
  refresh(ids: readonly string[]): void {
    const state = this.host.state();
    for (const id of ids) {
      const fence = this.fences.get(id);
      if (!fence || this.waiting.has(id)) continue;
      for (const drawn of objectSlotInstances(state, fence)) this.replace(drawn.slotId, fence.elevation, drawn);
    }
  }

  /**
   * Draws the placed fences `preview` touches as it would leave them: those beside each object it
   * adds and each fence it takes away, and each fence it moves, at its new place. The fences the last
   * preview touched and this one does not go back to the map's shapes, so null puts them all back.
   * Returns whether anything was re-placed; the same preview over the same map re-places nothing.
   * A moved fence's stored instance (`drawn`, `boundingBox`) sits at its target until the preview ends.
   * Without `neighbours` (an edit that would be refused gives them nothing) only the moved fences
   * are re-placed, still in the shapes the preview gives them.
   */
  previewJoins(preview: JoinPreview | null, neighbours = true): boolean {
    const state = this.host.state();
    const key = preview ? `${state.objectsVersion}:${neighbours}:${[...preview.removedIds].join()}:${preview.added.map(drawnAs).join(';')}` : '';
    if (key === this.previewKey) return false;
    this.previewKey = key;
    const touched = new Map<string, PlacedObject>();
    for (const obj of preview?.added ?? []) if (this.fences.has(obj.id)) touched.set(obj.id, obj);
    if (preview && neighbours) {
      const near = new Set<string>();
      for (const id of preview.removedIds) {
        const fence = this.fences.get(id);
        if (fence) for (const n of joinNeighbourIds(state, fence)) near.add(n);
      }
      for (const obj of preview.added) for (const n of joinNeighbourIds(state, obj)) near.add(n);
      for (const id of near) {
        const fence = this.fences.get(id);
        if (fence && !preview.removedIds.has(id)) touched.set(id, fence);
      }
    }
    const joins = { preview: preview ?? undefined };
    for (const [id, obj] of touched) {
      if (this.waiting.has(id)) continue;
      for (const drawn of objectSlotInstances(state, obj, joins)) this.replace(drawn.slotId, objectElevation(state, obj), drawn);
    }
    const back = [...this.previewed].filter((id) => !touched.has(id));
    this.refresh(back);
    const changed = touched.size > 0 || back.length > 0;
    this.previewed = new Set(touched.keys());
    return changed;
  }

  /** Rebuilds the set from the live map: every slot, road id and elevation record is bookkeeping
   *  about a set the scene stopped mirroring. The group meshes stay (capacity is reusable); only
   *  their counts and instances are rewritten. */
  reset(): void {
    for (const group of this.groups.values()) group.mesh.count = 0;
    this.slots = new InstanceSlots();
    this.roadIds.clear();
    this.elevations.clear();
    this.waiting.clear();
    this.fences.clear();
    this.previewed.clear();
    this.previewKey = '';
    this.buildAll();
  }

  /** Each instance that draws object `id`: its body, then its deck parts when it has them. */
  *drawn(id: string): Generator<DrawnSlot> {
    for (const slotId of objectSlotIds(id)) {
      const ref = this.slots.slotOf(slotId);
      const group = ref ? this.groups.get(ref.group) : undefined;
      const inst = ref && group ? group.instances[ref.slot] : null;
      if (ref && group && inst) yield { group, slot: ref.slot, inst };
    }
  }

  /** `drawn`, or nothing while `id` is out of view, for what writes its matrices as it moves. */
  drawnInView(id: string): Iterable<DrawnSlot> {
    const [body] = objectSlotIds(id);
    return body !== undefined && this.hides(body, this.elevations.get(body) ?? 0) ? [] : this.drawn(id);
  }

  private hides(slotId: string, elevation: number): boolean {
    return this.host.hiddenLayers().has(elevation) || !this.host.contentShows(slotOwner(slotId));
  }

  /** Zero-scales the instances newly hidden and rewrites the ones that came back, on the `changed`
   *  elevations or on all; a slot keeps its metadata, so unhiding restores the real transform. */
  applyVisibility(changed?: readonly number[]): void {
    for (const [id, elev] of this.elevations) {
      if (changed && !changed.includes(elev)) continue;
      const ref = this.slots.slotOf(id);
      if (!ref) continue;
      const group = this.groups.get(ref.group);
      const inst = group?.instances[ref.slot];
      if (!group || !inst) continue;
      if (this.hides(id, elev)) writeHiddenInstance(group, ref.slot);
      else writeInstance(group, ref.slot, inst);
    }
  }

  /** Draws `obj`'s instances at its transform without touching the canonical instance metadata:
   *  the move preview's frame. An object that takes part in fence joins is left to `previewJoins`,
   *  which places its shape too, so its stored instance sits at the target until the preview ends. */
  showAt(obj: PlacedObject): void {
    if (this.fences.has(obj.id)) return;
    for (const resolved of objectSlotInstances(this.host.state(), obj)) {
      const ref = this.slots.slotOf(resolved.slotId);
      const group = ref ? this.groups.get(ref.group) : undefined;
      if (!ref || !group?.instances[ref.slot]) continue;
      if (this.hides(resolved.slotId, objectElevation(this.host.state(), obj))) writeHiddenInstance(group, ref.slot);
      else writeInstance(group, ref.slot, resolved.inst);
      this.noteTop(group, resolved.inst);
    }
  }

  /** Swaps every model and deck group onto the geometry of the current quality. */
  requalify(): void {
    for (const [key, group] of this.groups) {
      const geo = key.startsWith('d:') ? deckGeometry(key.slice(2), this.host.quality())
        : key.startsWith('m:') ? groupModelGeometry(key, this.host.quality()) : null;
      if (!geo) continue;
      if (!key.startsWith('d:')) ensureFadeRadius(geo);
      group.geo = geo;
      group.mesh.geometry = geo;
    }
  }

  /** The highest world height any object has stood to since the scene was built, a move preview's
   *  place included and a tween's overshoot not: the camera's near plane stays clear of everything
   *  under the scene's ceiling (`camera/depth-range.ts`). It never comes down. */
  top(): number {
    return this.highest;
  }

  private noteTop(group: InstanceGroup, inst: ObjectInstance): void {
    if (!group.geo.boundingBox) group.geo.computeBoundingBox();
    this.highest = Math.max(this.highest, inst.y + group.geo.boundingBox!.max.y * inst.scaleY);
  }

  /** Selection bounds use the occupied footprint in X/Z and the rendered body's vertical extent.
   *  Objects without an instanced body use the overlay's flat footprint fallback. */
  boundingBox(id: string): THREE.Box3 | null {
    const state = this.host.state();
    const obj = state.objects.get(id);
    const ref = this.slots.slotOf(id);
    if (!obj || !ref) return null;
    const group = this.groups.get(ref.group);
    const inst = group?.instances[ref.slot];
    if (!group || !inst) return null;
    if (!group.geo.boundingBox) group.geo.computeBoundingBox();
    const m = composeInstance(new THREE.Matrix4(), inst);
    const box = group.geo.boundingBox!.clone().applyMatrix4(m);
    const { width, height } = state.template;
    const corner = cellCornerWorld(obj.position.x, obj.position.y, width, height, PLACEMENT_GRID);
    const size = getPlacedObjectSize(obj);
    box.min.x = corner.x; box.max.x = corner.x + size.w;
    box.min.z = corner.z; box.max.z = corner.z + size.h;
    return box;
  }

  /** The nearest object whose mesh `rc` hits, with the hit's distance along the ray. */
  pick(rc: THREE.Raycaster): { dist: number; id: string } | null {
    let best: { dist: number; id: string } | null = null;
    for (const [key, group] of this.groups) {
      if (group.mesh.count === 0) continue;
      if (group.boundsStale) {
        group.mesh.boundingSphere = null;
        group.mesh.boundingBox = null;
        group.boundsStale = false;
      }
      for (const hit of rc.intersectObject(group.mesh, false)) {
        if (hit.instanceId === undefined) continue;
        const slotId = this.slots.idAt(key, hit.instanceId);
        if (!slotId) continue;
        const id = slotOwner(slotId);
        if (!best || hit.distance < best.dist) best = { dist: hit.distance, id };
      }
    }
    return best;
  }

  /** Refines each icon-sprite instance's tint from the category fallback to its icon's real
   *  dominant colour (async; per unique icon, once loaded). Degrades gracefully: if an icon never
   *  loads, the category colour stays. */
  refineIconColors(): void {
    const arts = new Set<IconArt>();
    for (const g of this.groups.values()) {
      if (g.isModel) continue; // models bake their colours
      for (const inst of g.instances) {
        if (inst?.icon) { const a = iconArt(inst.icon); if (a) arts.add(a); }
      }
    }
    const col = new THREE.Color();
    for (const art of arts) {
      void iconDominantColor(art).then((rgb) => {
        if (!rgb || !this.host.running()) return;
        let changed = false;
        for (const g of this.groups.values()) {
          if (g.isModel) continue;
          let touched = false;
          g.instances.forEach((inst, i) => {
            if (inst?.icon && iconArt(inst.icon) === art) {
              g.mesh.setColorAt(i, col.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace));
              touched = true;
            }
          });
          if (touched && g.mesh.instanceColor) g.mesh.instanceColor.needsUpdate = true;
          if (touched) changed = true;
        }
        if (changed) this.host.requestRender();
      });
    }
  }

  /** Frees the per-instance buffers (instanceMatrix, instanceColor). Not their geometry: that is
   *  the shared model and archetype geometry, freed when the last scene's cache lease ends. */
  dispose(): void {
    this.disposed = true;
    this.waiting.clear();
    this.fences.clear();
    this.previewed.clear();
    for (const mesh of this.instanced) mesh.dispose();
  }

  /** Puts one instance in its group's next slot under `slotId`. */
  private place(slotId: string, elevation: number, resolved: { groupKey: string; inst: ObjectInstance }): void {
    const group = this.ensureGroup(resolved.groupKey);
    if (!group) return;
    const slot = this.slots.add(slotId, resolved.groupKey);
    if (slot >= group.capacity) this.growGroup(resolved.groupKey, group);
    group.instances[slot] = resolved.inst;
    this.noteTop(group, resolved.inst);
    this.elevations.set(slotId, elevation);
    if (this.hides(slotId, elevation)) writeHiddenInstance(group, slot);
    else writeInstance(group, slot, resolved.inst);
    group.mesh.count = this.slots.count(resolved.groupKey);
  }

  /** Puts `resolved` in the slot `slotId` holds, moving it to another group when its group changed. */
  private replace(slotId: string, elevation: number, resolved: { groupKey: string; inst: ObjectInstance }): void {
    const ref = this.slots.slotOf(slotId);
    const group = ref?.group === resolved.groupKey ? this.groups.get(ref.group) : undefined;
    if (!ref || !group) {
      this.free(slotId);
      this.place(slotId, elevation, resolved);
      return;
    }
    group.instances[ref.slot] = resolved.inst;
    this.noteTop(group, resolved.inst);
    if (this.hides(slotId, elevation)) writeHiddenInstance(group, ref.slot);
    else writeInstance(group, ref.slot, resolved.inst);
  }

  /** Frees the slot `slotId` holds, if any. */
  private free(slotId: string): void {
    this.elevations.delete(slotId);
    const removed = this.slots.remove(slotId);
    if (!removed) return; // not instanced (trimmed road, or unknown)
    const group = this.groups.get(removed.group);
    if (!group) return;
    if (removed.moved) {
      const inst = group.instances[removed.moved.fromSlot]!;
      group.instances[removed.slot] = inst;
      group.instances[removed.moved.fromSlot] = null;
      if (this.hides(removed.moved.id, this.elevations.get(removed.moved.id) ?? 0)) writeHiddenInstance(group, removed.slot);
      else writeInstance(group, removed.slot, inst);
    } else {
      group.instances[removed.slot] = null;
    }
    group.mesh.count = this.slots.count(removed.group);
    group.mesh.instanceMatrix.needsUpdate = true;
  }

  private ensureGroup(key: string): InstanceGroup | null {
    const existing = this.groups.get(key);
    if (existing) return existing;
    // 'm:<id>' → bespoke per-item model and 'd:<id>' → an item's deck parts (baked vertex colours,
    // no instance tint); 'a:<archetype>' → category archetype (white material + per-instance tint).
    const isDeck = key.startsWith('d:');
    const isModel = isDeck || key.startsWith('m:');
    const quality = this.host.quality();
    const geo = isDeck ? deckGeometry(key.slice(2), quality) : isModel ? groupModelGeometry(key, quality) : archetypeGeometry(key.slice(2) as ArchetypeKey);
    if (!geo) return null;
    ensureFadeRadius(geo);

    const group: InstanceGroup = { mesh: this.addMesh(key, geo, 16), capacity: 16, isModel, geo, instances: [], boundsStale: false };
    this.groups.set(key, group);
    return group;
  }

  private addMesh(key: string, geo: THREE.BufferGeometry, capacity: number): THREE.InstancedMesh {
    const mesh = makeInstancedMesh(key, geo, capacity, this.host);
    this.host.scene.add(mesh);
    this.instanced.push(mesh);
    return mesh;
  }

  /** Doubles a full group's capacity, copying the live instance buffers. */
  private growGroup(key: string, group: InstanceGroup): void {
    const old = group.mesh;
    const next = this.addMesh(key, group.geo, group.capacity * 2);
    (next.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
    next.instanceMatrix.needsUpdate = true;
    if (old.instanceColor) {
      // Materialize the color buffer at the new capacity before copying.
      next.setColorAt(0, new THREE.Color());
      (next.instanceColor!.array as Float32Array).set(old.instanceColor.array as Float32Array);
      next.instanceColor!.needsUpdate = true;
    }
    next.count = old.count;
    this.host.scene.remove(old);
    old.dispose();
    this.instanced = this.instanced.filter((m2) => m2 !== old);
    group.mesh = next;
    group.capacity *= 2;
  }
}
