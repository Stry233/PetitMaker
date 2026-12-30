import { isLandmarkItem } from '../../../core/model/planet/landmarks';
import type { ContentView } from '../../../state/map/content-view';
import * as PIXI from 'pixi.js-legacy';
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { maxRenderScale } from '../../../platform/device/device-quality';
import { TILE_SIZE } from '../geometry/world';
import type { GridState, MacroCoord, PlacedObject } from '../../../core/model/types';
import { footprintCells } from '../../../core/grid/footprint';
import { getCatalogItem } from '../../../state/catalog/catalog';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';
import { coatingLayer, hasTrait, isCoatingItem, isRamp, isRug, isSurfacePrint } from '../../../core/model/catalog/traits';
import { roadLookup } from '../../../state/objects/object-index';
import { isMotionReduced } from '../../../platform/channels/motion-state';
import { objectElevation, getPlacedObjectSize } from '../../../state/objects/object-geometry';
import { tableUnder } from '../../../state/objects/table-top';
import { hexStringToNumber } from '../../../core/base/color';
import { iconArt } from '../../../assets/icon-urls';
import { animConfig } from '../../shared/motion/anim-config';
import { FALLBACK_TINT } from '../../shared/icon/item-tint';
import { spawnPuff } from '../draw/particles';
import { getIconTexture, iconColor } from '../draw/icon-texture';
import { poseSprite } from '../draw/sprite-fit';
import { drawRamp } from '../draw/ramp-graphic';
import { objectSpritePose, type SpritePose } from '../draw/object-sprite';
import type { CullRect } from './chunk-grid';
import { ObjectBuckets, type Tier } from './object-buckets';
import { IconLod } from './icon-lod';
import { RoadSurfaces } from './road-surfaces';
import { materialTexture } from '../draw/road-surface';
import { animateSquash, animateRotation, animateGroupRotation, animateRemove } from './object-animations';
import type { GroupRotation } from '../../../tools/pointer/runtime';
import { OBJECT_CHILD } from '../draw/object-children';
import { ObjectLabels } from './object-labels';
import { settleAtOnce, type PlayBeat } from '../../shared/viewport/frame-loop';

// Backing tint for an object with no sprite/color of its own — the shared fallback from
// anim-config (single source; the 3D poof tint reads the same table).
const OBJECT_COLOR = FALLBACK_TINT;
const OBJECT_ALPHA = 0.5;
const CORNER_RADIUS = 6;


/**
 * Everything about an object that its drawing depends on, as one comparable string.
 *
 * The fields are exactly those `addObjects` reads: change this when that does, or `sync` stops
 * noticing an edit it should redraw. `patchOnly` is in because it decides whether a road is drawn as
 * a trimmed shape at all, and `corners` because it decides which way.
 */
function drawnAs(o: PlacedObject): string {
  return [
    o.catalogId, o.position.x, o.position.y, o.rotation, o.elevation,
    o.icon ?? '', o.color ?? '', o.patchOnly ? 1 : 0, o.corners?.join('') ?? '',
  ].join('|');
}

/** What the layer reads from the view that owns it. */
interface ObjectLayerDeps {
  /** The map this layer draws: the editor's in the editor, a figure's or a capture's own elsewhere. */
  state(): GridState | null;
  /** Opens the owning renderer's render window. */
  requestRender: () => void;
  /** Plays the placement, turn and removal beats on the owning renderer's frame loop; without one
   *  they land on their end states at once. */
  play?: PlayBeat;
}

type Size = { w: number; h: number };

/** A rounded box over the whole footprint: an icon's multi-cell backing, or an item's placeholder. */
function footprintBox(size: Size, fill: number, alpha: number): PIXI.Graphics {
  const g = new PIXI.Graphics();
  g.beginFill(fill, alpha);
  g.drawRoundedRect(0, 0, size.w * TILE_SIZE, size.h * TILE_SIZE, CORNER_RADIUS);
  g.endFill();
  return g;
}

/** The mark an object of an unknown item shows on its box. */
const UNKNOWN_ITEM_MARK = '?';

export class ObjectLayer {
  public readonly container: PIXI.Container;
  readonly requestRender: () => void;
  private objectMap: Map<string, PIXI.Container> = new Map();
  /** What each drawn object looked like when its sprite was built, by id — see `drawnAs`. `sync`
   *  compares against it, which is the only way that pass can notice an object edited in place. */
  private drawnFrom: Map<string, string> = new Map();
  /** Each drawn object's footprint as drawn, by id: an object edited in place or removed no longer
   *  tells where it stood. */
  private drawnRects = new Map<string, { x: number; y: number; w: number; h: number }>();
  /** The icon sprites, whose textures follow the zoom. */
  private readonly lod = new IconLod();
  private pendingPlop = new Set<string>();
  /** The elevation labels, built lazily for the wrappers on screen. */
  private readonly labels = new ObjectLabels({
    wrappers: () => this.objectMap.values(),
    onScreen: () => this.buckets.onScreen(),
    requestRender: () => this.requestRender(),
  });

  /** The road surfaces this layer's road tiles draw as. */
  private readonly roads = new RoadSurfaces({
    container: () => this.container,
    requestRender: () => this.requestRender(),
    surfaceContainerFor: (elev) => this.buckets.surfaceContainerFor(elev),
    state: () => this.deps.state(),
  });

  private readonly play: PlayBeat;
  /** Where each wrapper stands: its elevation's container and chunk bucket. */
  private readonly buckets: ObjectBuckets;

  constructor(private readonly deps: ObjectLayerDeps) {
    this.requestRender = deps.requestRender;
    this.play = deps.play ?? settleAtOnce;
    this.container = new PIXI.Container();
    this.container.sortableChildren = true; // layer containers sort by zIndex = elevation
    this.buckets = new ObjectBuckets(this.container, this.play);
  }

  /** Rebuild the road surfaces now (captures call this; everything else goes through the
   *  scheduler). */
  flushRoadRegions(): void {
    this.roads.flush();
  }

  /** The road-surface rebuild the scheduler queued, run by the renderer before it paints a frame. */
  flushQueuedRoadRegions(): void {
    this.roads.flushQueued();
  }

  /** Toggle chunk visibility against the camera rect (called per viewport change). */
  cull(rect: CullRect): void {
    this.buckets.cull(rect);
    // Newly visible chunks may hold objects whose labels were deferred.
    this.labels.cullChanged();
  }

  setShowNumbers(show: boolean): void {
    this.labels.setShown(show);
  }

  /** Gate the elevation labels by zoom, exactly like the terrain number raster. Called per viewport
   *  change from MapRenderer. */
  setNumberZoom(zoom: number): void {
    this.labels.setZoom(zoom);
  }

  setLayerVisibility(visibility: Record<number, boolean>): void {
    this.requestRender();
    this.buckets.setLayerVisibility(visibility);
  }

  setContentView(view: ContentView): void {
    this.requestRender();
    this.buckets.setContentView(view);
  }

  withAllContent<T>(capture: () => T): T {
    return this.buckets.withAllContent(capture);
  }

  /** Synchronous capture preserves in-flight fades without advancing or cancelling them. */
  withAllLayersVisible<T>(capture: () => T): T {
    return this.buckets.withAllLayersVisible(capture);
  }

  /** Swap icon textures to the LOD bucket matching the live zoom (device px). */
  updateLod(zoom: number, resolution: number): void {
    this.lod.update(zoom, resolution);
  }

  /** Reports that this layer's sprites draw their icon textures no more, for a layer destroyed
   *  with its parent instead of by removing its objects. */
  releaseIcons(): void {
    this.lod.clear();
  }

  /**
   * Reconcile the layer with the full set of placed objects: drop what is gone, add what is new,
   * and redraw what changed under an id it already holds.
   *
   * That last case is why this compares `drawnAs` rather than only the id set. A road's corner cut
   * edits its object in place (same id, new corners, rotation and patchOnly), so a pass that asks only
   * "which ids exist" agrees with state and leaves the stale sprite standing.
   */
  sync(objects: Map<string, PlacedObject>): void {
    // Every ordinary removal path (removeObjects, below) drops its own id from this map already;
    // this bulk pass catches an id that left objectMap some other way (see animateRemove, which
    // detaches from objectMap immediately but destroys the sprite later). sync() runs only at bulk
    // moments (load/undo/generate), never per stroke.
    this.lod.prune();
    this.requestRender();
    const toRemove: string[] = [];
    for (const id of this.objectMap.keys()) {
      if (!objects.has(id)) {
        toRemove.push(id);
      }
    }
    this.removeObjects(toRemove);

    const toAdd: PlacedObject[] = [];
    for (const [id, obj] of objects) {
      // Never drawn, or drawn from something this object no longer is. `addObjects` replaces an id
      // it already holds, so a redraw needs no removal first.
      if (!this.objectMap.has(id) || this.drawnFrom.get(id) !== drawnAs(obj)) {
        toAdd.push(obj);
      }
    }
    this.addObjects(toAdd);
    this.roads.schedule();
  }

  /** Destroys every object's drawing and every road surface; the next `sync` draws the map whole. */
  clear(): void {
    this.sync(new Map());
    this.roads.clear();
  }

  /** The cells object `id` covered when it was drawn, or null when it is not drawn. */
  drawnCells(id: string): MacroCoord[] | null {
    const r = this.drawnRects.get(id);
    return r ? footprintCells(r.x, r.y, r.w, r.h) : null;
  }

  /**
   * Draw the given objects: the item's icon sprite where it has one, else a coloured rounded rect
   * carrying the first three characters of its catalog id (a road draws as its surface region).
   */
  addObjects(objects: PlacedObject[]): void {
    const gridState = this.deps.state();
    for (const obj of objects) {
      if (this.objectMap.has(obj.id)) this.removeObjects([obj.id]); // idempotent: re-adding an id replaces, never orphans the old sprite
      const item = getCatalogItem(obj.catalogId);
      const size = getPlacedObjectSize(obj);
      // The live surface, not the one the placement recorded: raise the ground under a road and the
      // stored number is the height the ground used to have (`objectElevation`).
      const elev = gridState ? objectElevation(gridState, obj) : obj.elevation;
      // A surface print's art: drawn as a decal and bucketed apart from the solid objects.
      const print = isSurfacePrint(item) ? item?.surfacePrint : undefined;

      const wrapper = new PIXI.Container();
      wrapper.name = obj.id;
      if (print) this.drawPrint(wrapper, obj, item, size);
      else if (isRamp(item) && item) drawRamp(wrapper, obj, item, size, { showNumbers: this.labels.visible(), requestRender: this.requestRender });
      else {
        this.drawBody(wrapper, obj, item, size);
        this.labels.record(wrapper, obj.id, elev, size.h);
      }
      wrapper.x = obj.position.x * TILE_SIZE;
      wrapper.y = obj.position.y * TILE_SIZE;

      this.objectMap.set(obj.id, wrapper);
      this.drawnFrom.set(obj.id, drawnAs(obj));
      this.drawnRects.set(obj.id, { x: obj.position.x, y: obj.position.y, w: size.w, h: size.h });
      const tier: Tier | null = this.roads.ids.has(obj.id) ? 'roads' : isRug(item) ? 'rugs' : gridState && tableUnder(gridState, obj, item) ? 'tops' : null;
      this.buckets.mount(wrapper, elev, size, { tier, printLayer: print ? coatingLayer(item) : undefined, landmark: isLandmarkItem(obj.catalogId) });
      // A deliberately point-placed object plops (squash + dust puff) the instant its wrapper
      // exists. Bulk adds never request a plop.
      if (this.pendingPlop.delete(obj.id)) this.playPlop(obj, item, size);
    }
    if (objects.some((o) => this.roads.ids.has(o.id))) this.roads.schedule();
  }

  /** A surface print: its art over the footprint, turned with the object (`objectSpritePose`). */
  private drawPrint(wrapper: PIXI.Container, obj: PlacedObject, item: CatalogEntry | undefined, size: Size): void {
    const pose = objectSpritePose(obj, item, size);
    if (pose?.art.kind !== 'print') return;
    const sprite = new PIXI.Sprite();
    poseSprite(sprite, pose, materialTexture(pose.art.pattern, this.requestRender), { x: 0, y: 0 }, this.requestRender);
    wrapper.addChild(sprite);
  }

  /** An object's body: its icon over the footprint, or without art a placeholder box and label (a
   *  road has neither: its region draws it). */
  private drawBody(wrapper: PIXI.Container, obj: PlacedObject, item: CatalogEntry | undefined, size: Size): void {
    // Self-described off-catalog objects (landmarks) carry their own colour; catalog objects use
    // item.color. This lets a landmark render through the normal object path.
    const bgColor = obj.color ?? item?.color;
    const fill = bgColor ? hexStringToNumber(bgColor) : OBJECT_COLOR;
    const alpha = bgColor ? 0.85 : OBJECT_ALPHA;
    const pose = objectSpritePose(obj, item, size);
    if (pose?.art.kind === 'icon') {
      // Non-1x1 footprints keep their background box (so the multi-cell extent stays visible) even
      // when an icon sits on top; 1x1 items show the icon alone.
      if (size.w > 1 || size.h > 1) wrapper.addChild(footprintBox(size, fill, alpha));
      this.drawIcon(wrapper, obj, item, size, pose);
      return;
    }
    if (isCoatingItem(item)) {
      // A road's surface is drawn by its region (`RoadSurfaces`): the connected same-material run
      // feathers as one whole, so no per-tile geometry exists to draw here. The wrapper stays for
      // what is per-tile: the elevation label, and the in-flight body a group tween lends it.
      this.roads.ids.add(obj.id);
    } else {
      wrapper.addChild(footprintBox(size, fill, alpha));
    }
    // Every catalog item has a sprite or a colour, so this is an object whose item the catalog does
    // not know (a save from a newer catalog): its box carries a question mark, never its raw id.
    if (!item?.color) {
      const label = new PIXI.Text(UNKNOWN_ITEM_MARK, {
        fontSize: Math.min(size.w, size.h) * TILE_SIZE * 0.6,
        fontFamily: APP_FONT_FAMILY,
      });
      label.anchor.set(0.5);
      label.x = (size.w * TILE_SIZE) / 2;
      label.y = (size.h * TILE_SIZE) / 2;
      label.rotation = (obj.rotation * Math.PI) / 180;
      wrapper.addChild(label);
    }
  }

  /**
   * The item's icon, posed by `objectSpritePose` against its actual texture dimensions (icons vary:
   * 256x256 plants, 700x400 bridges) and scaled on load if the image has not decoded yet. The LOD
   * budget is in device px: footprint x renderer resolution (the DPR cap) x4 zoom-in headroom. The
   * resolution must be in it: a world-px budget would upscale at zoom > 1, leaving the map icon
   * blurry while the same icon is crisp as a DOM <img> in the placement panel.
   */
  private drawIcon(wrapper: PIXI.Container, obj: PlacedObject, item: CatalogEntry | undefined, size: Size, pose: SpritePose): void {
    if (pose.art.kind !== 'icon') return;
    const { icon } = pose.art;
    const footprintPx = Math.max(size.w, size.h) * TILE_SIZE;
    const tex = getIconTexture(icon, footprintPx * maxRenderScale() * 4);
    const sprite = new PIXI.Sprite();
    // animateRotation tweens this; a footprint-turning item's art rests upright and spins in only as it turns.
    if (item && (item.rotatable || hasTrait(item, 'footprintTurn'))) sprite.name = OBJECT_CHILD.icon;
    poseSprite(sprite, pose, tex, { x: 0, y: 0 }, this.requestRender);
    this.lod.track(obj.id, sprite, icon, footprintPx); // starts on the oversized default; the next updateLod settles it
    wrapper.addChild(sprite);
  }

  /** The placement plop: a squash, and dust in the icon's own hue (the warm default until the
   *  texture decodes) kicked up across the footprint's base and drawn under the icon. Bigger
   *  objects scale the travel by their extent and add a few particles so the spread stays full. */
  private playPlop(obj: PlacedObject, item: CatalogEntry | undefined, size: Size): void {
    this.animateSquash(obj.id, Math.max(size.w, size.h));
    const place = animConfig.puff.place;
    const placeArt = item?.icon ? iconArt(item.icon) : undefined;
    const placeColor = (placeArt ? iconColor(placeArt) : null) ?? place.color;
    const ext = (size.w + size.h) / 2;
    spawnPuff(
      this.container,
      (obj.position.x + size.w / 2) * TILE_SIZE,
      (obj.position.y + size.h) * TILE_SIZE,
      {
        count: Math.min(animConfig.puff.globalCap, Math.round(place.count * Math.sqrt(ext))),
        color: placeColor, spreadPx: place.spread * TILE_SIZE * ext,
        lifetimeMs: place.lifetimeMs, risePx: place.risePx, gravity: place.gravity,
        arcSpread: place.arcSpread, maxRadiusPx: place.maxRadiusPx, behind: true,
      },
      this.play,
    );
  }

  /**
   * Remove and destroy the visuals for the given object IDs.
   */
  removeObjects(ids: string[]): void {
    for (const id of ids) {
      if (this.roads.ids.delete(id)) this.roads.schedule();
      const wrapper = this.objectMap.get(id);
      if (wrapper) {
        this.buckets.unmount(wrapper);
        wrapper.destroy({ children: true });
        this.objectMap.delete(id);
      }
      this.drawnFrom.delete(id);
      this.drawnRects.delete(id);
      this.labels.forget(id);
      // O(1) by key: removal must never cost a walk over every sprite on the map,
      // since a trim stroke removes and re-adds coatings several times per dab.
      this.lod.forget(id);
    }
  }

  /**
   * Mark an object id to "plop" (squash + dust puff) the instant its wrapper is
   * next created in addObjects. Called only for a deliberate point-placement, so
   * bulk adds (load / undo / generate / scatter) never animate.
   */
  requestPlop(id: string): void {
    this.pendingPlop.add(id);
  }

  /** Delegates to object-animations.ts animateSquash — see there for the design notes. */
  animateSquash(objectId: string, sizeCells = 1): void {
    animateSquash(this.objectMap, objectId, sizeCells, this.play);
  }

  /** Delegates to object-animations.ts animateRotation — see there for the design notes. */
  animateRotation(id: string, fromDeg: number, toDeg: number, onFrame?: (eased: number) => void): void {
    animateRotation(this.objectMap, id, { fromDeg, toDeg }, this.play, onFrame);
  }

  /** Delegates to object-animations.ts animateGroupRotation — see there for the design notes.
   *  Road members need a body to fly: a surface cannot stretch between members on different arcs,
   *  so their surfaces draw as `shared/road/flight.ts` describes, the same split the 3D mesher makes. Each
   *  carried road's wrapper wears its one-tile surfaces for the sweep; landing rebuilds the surfaces
   *  at rest. */
  animateGroupRotation(turn: GroupRotation, onFrame?: (eased: number) => void): void {
    const roadMembers = turn.members.filter((m) => this.roads.ids.has(m.id));
    if (roadMembers.length === 0 || isMotionReduced()) {
      animateGroupRotation(this.objectMap, turn, this.play, onFrame);
      return;
    }
    const gridState = this.deps.state();
    const roads = gridState ? roadLookup(gridState) : null;
    for (const m of roadMembers) this.roads.inFlight.add(m.id);
    // The standing parts replace the carried surfaces before the first frame of the sweep.
    this.flushRoadRegions();
    const flightGfx: PIXI.Graphics[] = [];
    for (const m of roadMembers) {
      const wrapper = this.objectMap.get(m.id);
      const obj = gridState?.objects.get(m.id);
      if (!wrapper || !obj || !roads) continue;
      const g = this.roads.carriedBody(obj, roads);
      // Surfaces are drawn in world px; the wrapper stands at the tile's corner.
      g.position.set(-obj.position.x * TILE_SIZE, -obj.position.y * TILE_SIZE);
      wrapper.addChildAt(g, 0);
      flightGfx.push(g);
    }
    animateGroupRotation(this.objectMap, turn, this.play, (eased) => {
      onFrame?.(eased);
      if (eased !== 1) return;
      for (const g of flightGfx) { g.parent?.removeChild(g); g.destroy(); }
      for (const m of roadMembers) this.roads.inFlight.delete(m.id);
      // Nothing moved since the tween began: the rebuild keeps every region and redraws only the landed surfaces.
      this.roads.schedule();
    });
  }

  /** Delegates to object-animations.ts animateRemove — see there for the design notes.
   *  Must be called before the RemoveObject command executes, while the wrapper still exists. */
  animateRemove(id: string): void {
    animateRemove(this.objectMap, this.container, id, this.deps.state()?.objects.get(id), this.play);
  }
}
