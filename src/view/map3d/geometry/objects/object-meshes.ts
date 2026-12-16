/**
 * Pure object-instance resolver: GridState → instance groups keyed by group key
 * ('m:<catalogId>', 'a:<archetypeKey>', 'd:<catalogId>'). No three.js; the scene
 * turns each group into one InstancedMesh.
 *
 * Transform convention (consistent for every object):
 *  - centre comes from getPlacedObjectSize (the rotated world footprint) so the
 *    proxy sits exactly where the 2D footprint is.
 *  - scale comes from the unrotated logical dims (width×height, or span×width for
 *    bridges); rotationY then orients it. This avoids double-applying rotation.
 *    A self-sized object (a landmark) stores its turned footprint, so it takes no turn.
 */
import { type GridState, type PlacedObject, type CatalogItem, type Rotation } from '../../../../core/model/types';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { getPlacedObjectSize, objectElevation, isSelfSized, standsOnWater } from '../../../../state/objects/object-geometry';
import { standingLift } from '../../../../state/objects/stand-height';
import { fencePoseOf, type JoinPreview } from '../../../../state/objects/fence-joins';
import { surfaceY, cellCornerWorld, layerToY, platformTopY, LAYER_HEIGHT, SPAN_DECK_CLEARANCE, bridgeDeckY, waterSurfaceY } from '../coords';
import { objectColor } from '../../draw/palette';
import { getDeckSpec, hasModel, modelGroupKey } from '../../models/registry';
import type { ArchetypeKey, ObjectInstance } from '../types';
import { isBridge, isCoating, isCoatingItem, isRamp, rampDropLayers } from '../../../../core/model/catalog/traits';
import { PLACEMENT_GRID } from '../../../../core/game/profile';

// Yaw per object rotation. The bespoke models front their door on -Z, but the 2D
// convention fronts rotation 0 south (+Y ↔ +Z world; see buildingGate), so every
// yaw is offset by π to face the same way as 2D — otherwise houses/facilities
// (the only items with a visible front) point the opposite direction. Symmetric
// items (trees, roads, bridges…) are unaffected by the 180°.
const ROT: Record<Rotation, number> = { 0: Math.PI, 90: Math.PI / 2, 180: 0, 270: -Math.PI / 2 };

/** The yaw, in radians about the up axis, the 3D view turns a model standing at `rotation` by. */
export const modelYaw = (rotation: Rotation): number => ROT[rotation];

const RAMP_SINK = 0.07;  // sink the ramp's low tip below grade (and grow its height to compensate) so a road meeting it tucks under, never overlaps

/** Y-rotation that points the unit ramp's high end (local +Z) at the world side
 *  the 2D renderer treats as "high": spanAxis y(rot 0/180) ↔ world Z, x(rot 90/270)
 *  ↔ world X; highAtStart (rot 0/90) ⇒ low-coordinate side. Derived to match
 *  `core/domain/terrain/ramp-span.ts:rampOrientation` exactly. */
const RAMP_ROT_Y: Record<Rotation, number> = { 0: Math.PI, 90: -Math.PI / 2, 180: 0, 270: Math.PI / 2 };

/** The archetype an object renders as — the one place object→shape is decided:
 *  the catalog category, else a flat platform (off-catalog self-described footprints like the
 *  a landmark). */
function archetypeFor(obj: PlacedObject, item: CatalogItem | undefined): ArchetypeKey {
  if (isSelfSized(obj)) return 'platform';
  return item ? item.category : 'platform';
}

/** Unrotated logical dims (X×Z before rotationY) used for scaling the unit geometry. */
function logicalDims(obj: PlacedObject, item: CatalogItem | undefined): { sx: number; sz: number } {
  if (isSelfSized(obj)) return { sx: obj.width, sz: obj.height };
  if (obj.spanLength && item) return { sx: obj.spanLength, sz: item.width };
  if (item) return { sx: item.width, sz: item.height };
  return { sx: 1, sz: 1 };
}

/**
 * Whether this object's body is meshed by buildRoadTrimMeshes instead of riding an instance: every
 * road is, since a road surface feathers at its boundary (vertex-colour rings no instanced unit
 * box can carry). `objectInstance` skips exactly this set, so anything that animates a body (the
 * 3D group-rotation tween) must offset the road mesh for these and an instance matrix for
 * everything else — asking the same question here is what keeps the two from disagreeing about
 * who draws a road.
 */
function isTrimMeshedRoad(obj: PlacedObject): boolean {
  return isCoatingItem(getCatalogItem(obj.catalogId));
}

/** Which 3D representation carries an object's body. 'none' means the map holds the object and
 *  neither path draws it, so anything iterating objects (the group-rotation tween) would drop it
 *  without a trace — the miss a caller must surface rather than skip. */
type BodyRoute = 'instanced' | 'roadTrim' | 'none';

/** The route for one object id (see BodyRoute). Model-side, so a test can assert that every member
 *  of an operation has a body to animate without standing up a WebGL scene. */
export function bodyRoute(state: GridState, id: string): BodyRoute {
  const obj = state.objects.get(id);
  if (!obj) return 'none';
  if (isTrimMeshedRoad(obj)) return 'roadTrim';
  return objectInstance(state, obj) ? 'instanced' : 'none';
}

/** Where a joining fence reads the fences around it: `on`, the live map when the state drawn from is
 *  a view of it with layers hidden (whose clamped ground would put a hidden fence on a lower layer),
 *  and `preview`, an edit not yet made. */
export interface JoinsRead {
  readonly on?: GridState;
  readonly preview?: JoinPreview;
}

/**
 * One object's instance + group. Group keys: 'm:<catalogId>' = a bespoke
 * per-item model (config-driven, scale 1 since the model is authored at the
 * item's footprint); 'a:<archetypeKey>' = a category archetype (scaled to the
 * footprint). A modeled ramp or bridge is authored in unit span space and
 * scaled across its span like the archetype. A joining fence draws the shape its neighbours give it
 * (`state/objects/fence-joins.ts:fencePoseOf`, read as `joins` says): its group key names the shape and the
 * yaw turns that canonical shape into place. Null = not instanced (a trimmed road is meshed by
 * buildRoadTrimMeshes instead).
 */
export function objectInstance(
  state: GridState, obj: PlacedObject, joins: JoinsRead = {},
): { groupKey: string; inst: ObjectInstance } | null {
  const { width, height } = state.template;
  const item = getCatalogItem(obj.catalogId);
  // Roads are meshed by buildRoadTrimMeshes, feather and all — never instanced.
  if (isTrimMeshedRoad(obj)) return null;
  const key = archetypeFor(obj, item);
  // Ramps + bridges can be modeled (authored in unit span/wedge space): a ramp
  // uses the ramp transform below, a bridge stretches its bespoke geometry across
  // the span (scaleX = spanLength, scaleZ = deck width) just like the archetype.
  // Only roads stay a pure scaling decal.
  const modeled = !!item && hasModel(item.id) && !isCoating(item);
  const bridgeModel = modeled && isBridge(item);
  const pose = modeled ? fencePoseOf(joins.on ?? state, obj, joins.preview) : null;
  const groupKey = modeled ? modelGroupKey(item!.id, objectElevation(state, obj), pose ?? undefined) : `a:${key}`;
  const size = getPlacedObjectSize(obj);              // rotated world footprint {w,h}
  const dims = logicalDims(obj, item);                // unrotated scale

  // Centre of the rotated footprint, anchored to the cell grid.
  const corner = cellCornerWorld(obj.position.x, obj.position.y, width, height, PLACEMENT_GRID);
  const center = { x: corner.x + size.w / 2, z: corner.z + size.h / 2 };
  const color = objectColor(obj, item);
  // Icon-sprite items refine to their icon's dominant colour (richer per-item
  // tint); colour-bearing items (roads, landmark floors) keep their explicit colour.
  const icon = (obj.color || item?.color) ? undefined : item?.icon;

  let inst: ObjectInstance;
  if (item && isRamp(item)) {
    // Ramps connect the lower terrain (elevation − drop) up to `elevation`. Sit
    // the unit wedge's base at the low surface and stretch it up by the drop, so
    // it rises from layer n−drop to layer n (not floating at n). The 90/270
    // rotations swap the footprint, so the wedge's footprint scale swaps too.
    const layers = rampDropLayers(item);
    const lowElev = Math.max(0, obj.elevation - layers);
    const swap = obj.rotation === 90 || obj.rotation === 270;
    inst = {
      x: center.x,
      // The low tip tucks under approach roads; the upper landing clears the plateau surface.
      y: layerToY(lowElev) - RAMP_SINK,
      z: center.z,
      rotationY: RAMP_ROT_Y[obj.rotation],
      scaleX: swap ? size.h : size.w,
      scaleY: layers * LAYER_HEIGHT + RAMP_SINK + SPAN_DECK_CLEARANCE,
      scaleZ: swap ? size.w : size.h,
      color,
      icon,
    };
  } else {
    // Everything stands on a surface the terrain provides: surfaceY, the slab top at layer 0 and the
    // terrain top above, or the waterline its layer's water is drawn at for an object afloat; an
    // object on a table or a raised surface's mound stands on its top, a cell being one world unit.
    const elev = objectElevation(state, obj);
    inst = {
      x: center.x,
      y: isBridge(item) ? bridgeDeckY(elev) : standsOnWater(state, obj, item) ? waterSurfaceY(elev) : surfaceY(elev) + standingLift(state, obj, item),
      z: center.z,
      // A self-sized object's width and height are already its turned footprint: its art rests
      // upright, so it takes the unturned yaw. A joined shape turns by its pose, whatever the object's turn.
      rotationY: modelYaw(pose ? (pose.turns * 90) as Rotation : obj.width !== undefined ? 0 : obj.rotation),
      // A footprint-authored model → no scaling; a bridge model is authored in
      // Unit span-space → stretch by (span × deck width); an archetype is a unit
      // shape → scale to the footprint.
      scaleX: bridgeModel ? dims.sx : modeled ? 1 : dims.sx,
      scaleY: 1,
      scaleZ: bridgeModel ? dims.sz : modeled ? 1 : dims.sz,
      color,
      icon,
    };
  }

  return { groupKey, inst };
}

/**
 * The instance that stands an object's deck parts on its platform, or null when it has none: the
 * item's `deckModel3d` at the deck top of a platform object, turned with the object's rotation and
 * scaled from the footprint it was authored at to the object's unturned one. Group key 'd:<catalogId>'.
 */
function deckInstance(state: GridState, obj: PlacedObject): { groupKey: string; inst: ObjectInstance } | null {
  const item = getCatalogItem(obj.catalogId);
  const spec = item ? getDeckSpec(item.id) : undefined;
  if (!item || !spec || archetypeFor(obj, item) !== 'platform') return null;
  const { width, height } = state.template;
  const size = getPlacedObjectSize(obj);
  const corner = cellCornerWorld(obj.position.x, obj.position.y, width, height, PLACEMENT_GRID);
  // The stored footprint is the turned one; the parts turn with it from their unturned layout.
  const across = obj.rotation % 180 !== 0;
  const [uw, uh] = across ? [size.h, size.w] : [size.w, size.h];
  return {
    groupKey: `d:${item.id}`,
    inst: {
      x: corner.x + size.w / 2,
      y: platformTopY(objectElevation(state, obj)),
      z: corner.z + size.h / 2,
      rotationY: ROT[obj.rotation] - ROT[0],
      scaleX: uw / spec.footprint[0],
      scaleY: 1,
      scaleZ: uh / spec.footprint[1],
      color: objectColor(obj, item),
    },
  };
}

/** The suffix of the slot that draws an object's deck parts, beside its body's slot. */
const DECK_SLOT = '\u0000deck';

/** The instance slots that may draw object `id`: its body's, then its deck parts'. */
export function objectSlotIds(id: string): readonly [string, string] {
  return [id, `${id}${DECK_SLOT}`];
}

/** The object a slot draws. */
export function slotOwner(slotId: string): string {
  return slotId.endsWith(DECK_SLOT) ? slotId.slice(0, -DECK_SLOT.length) : slotId;
}

/** Every instance that draws `obj`, under the slot it takes: its body, then its deck parts. None for a
 *  trim-meshed road. */
export function objectSlotInstances(
  state: GridState, obj: PlacedObject, joins: JoinsRead = {},
): Array<{ slotId: string; groupKey: string; inst: ObjectInstance }> {
  const body = objectInstance(state, obj, joins);
  if (!body) return [];
  const [bodyId, deckId] = objectSlotIds(obj.id);
  const deck = deckInstance(state, obj);
  return [{ slotId: bodyId, ...body }, ...(deck ? [{ slotId: deckId, ...deck }] : [])];
}
