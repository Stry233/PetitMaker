/*
 * Lay a blueprint body on a map where it fits. Its lowest ground lands on the surface under it, and
 * is filled up to that surface where the body's objects or terrain need it, and its rises stack on
 * that surface. Existing work wins: terrain is only ever raised, never lowered, cut or reshaped, save
 * an uncut top block the body's water turns into water at the same height and standing water the
 * body's land in water turns into ground level with it; each part (a terrain
 * column, a corner cut, an object) lands only where the live rules accept it, and nothing that stood
 * before is removed.
 */
import { ELEVATION_MAX } from '../../core/game/profile';
import type { FlipStep, Orientation } from '../../core/base/coords';
import { cellKey } from '../../core/grid/rect';
import { placeObjectCommand, removeObjectCommand } from '../../core/model/command-build';
import { CLEARING_ELEVATION, clonePlacedObject, cloneTerrain, getCell } from '../../core/model/grid-model';
import { generateId, generateObjectId } from '../../core/model/object-id';
import { BARE_GROUND, mapGroups, withSkipped, type GroupCell, type GroupSeed, type PlacedGroup } from '../../core/model/placed-group';
import { TerrainType, type Command, type GridState, type MacroCoord, type PlacedObject, type TerrainCell } from '../../core/model/types';
import type { BlueprintBody } from '../../core/model/blueprint';
import { createDefaultRegistry } from '../../rules';
import { createExecutor } from '../../state/executor';
import { GROUPS_RIDER } from '../../state/map/map-riders';
import { standingViolations } from '../../rules/legality';
import type { PasteDoor } from '../objects/arrangement';
import { buildColumns, carriedMass, layCarriedCuts, paintLayer } from '../generation/terrain-plan';
import { orientBody } from './turn';
import { landed, landing, skipped, terrainLays } from './terrain-lays';
import { settle, settledLays } from './settle';
import { landingOffers, objectOffers, objectTakes, quietSink } from './object-offers';

/** Where a body lands: its frame's top-left object cell and the orientation it is laid at inside
 *  its frame, mirrored left to right first when `mirror`, then turned `quarters` clockwise. The height
 *  comes from the map under it (`baseOf`). */
export interface BlueprintPlacement extends Orientation { readonly at: MacroCoord }

/** What one placement laid: the objects it placed, the terrain cells it built, and the parts it
 *  skipped; and the group it recorded, when it was given a seed and laid anything. */
export interface BlueprintLaid {
  readonly placed: readonly string[];
  readonly cells: readonly MacroCoord[];
  readonly skips: PlacementSkips;
  readonly group?: PlacedGroup;
}

/** What a placement records its group under: a seed, the id of the group it lays again (a turn, a
 *  flip or a move), which it replaces, a new id without one, and the group's place in Flip's cycle. */
type PlacementSeed = GroupSeed & { readonly id?: string; readonly flip?: FlipStep };

/** Parts a placement left out: terrain cells, objects the rules refused, objects at their item's
 *  limit, and objects naming items the catalog lacks. */
export interface PlacementSkips { readonly ground: number; readonly objects: number; readonly capped: number; readonly unknown: number }

/** What a placement would lay, for its ghost: the terrain cells it builds up and those it must skip
 *  (both on the terrain grid), the terrain each built cell lands as, at its absolute layer within
 *  the map's top layer and with its cuts (parallel to `cells`), the objects expected to land, and the
 *  base elevation the body's lowest ground lands at. */
export interface BlueprintPreview {
  readonly cells: readonly MacroCoord[];
  readonly terrain: readonly TerrainCell[];
  readonly blocked: readonly MacroCoord[];
  readonly objects: readonly PlacedObject[];
  /** The body's objects that would not land here, standing where they would have. */
  readonly skippedObjects: readonly PlacedObject[];
  readonly base: number;
  /** The standing objects the placement takes up to lay again, for a placed group moved, turned or
   *  flipped whole; absent for a placement that adds alone. */
  readonly moves?: readonly string[];
}

/** The ghost of `body` laid as `p` asks, read off the map as it stands; it lays nothing. */
export function previewBlueprint(door: PasteDoor, body: BlueprintBody, p: BlueprintPlacement): BlueprintPreview {
  const { state } = door;
  const turned = orientBody(body, p);
  const { lays, base } = settledLays(door, turned, p.at);
  const laying = lays.filter((l) => l.verdict === 'lay');
  const laid = new Set(laying.map((l) => cellKey(l.at.x, l.at.y)));
  let n = 0;
  const { offers, riders } = objectOffers(state, turned, p.at, base, () => `blueprint-ghost-${n++}`);
  const landed = new Set(landingOffers(door, laid, offers, riders));
  const objects = offers.filter((o) => landed.has(o)).map(({ obj }) => obj);
  const skippedObjects = offers.filter((o) => !landed.has(o)).map(({ obj }) => obj);
  return {
    cells: laying.map((l) => l.at), terrain: laying.map((l) => landing(l.t)), blocked: lays.filter(skipped).map((l) => l.at),
    objects, skippedObjects, base,
  };
}

/**
 * The base `body` laid as `p` asks lands on when all of it lands on open ground, judged as its ghost
 * is: every terrain cell it holds is built from what the target holds, none already standing there
 * and none skipped, every object it offers is expected to land, and it lays something; null
 * otherwise. A paste looking for room asks this of each place it tries.
 */
export function openLanding(door: PasteDoor, body: BlueprintBody, p: BlueprintPlacement): number | null {
  const { state } = door;
  const turned = orientBody(body, p);
  const judged = terrainLays(state, turned, p.at);
  const { base } = judged;
  if (judged.lays.some((l) => l.verdict === 'blocked' || (l.verdict === 'kept' && !l.footing))) return null;
  const lays = settle(door, turned, judged.area, base, judged.lays);
  if (lays.some(skipped)) return null;
  const laid = new Set(lays.filter((l) => l.verdict === 'lay').map((l) => cellKey(l.at.x, l.at.y)));
  let n = 0;
  const { offers, riders } = objectOffers(state, turned, p.at, base, () => `blueprint-ghost-${n++}`);
  if (laid.size === 0 && offers.length === 0) return null;
  return landingOffers(door, laid, offers, riders).length === offers.length ? base : null;
}

/** `fn` run through `door`'s hold where it has one (`PasteDoor.hold`), so a lay of hundreds of
 *  commands reaches the map's listeners as one change of objects; run as it stands otherwise. */
export function heldBy<T>(door: PasteDoor, fn: () => T): T {
  return door.hold ? door.hold(fn) : fn();
}

/**
 * Lay `body` as `p` asks, as one undo step. Terrain first: each column `settle` keeps is built up from
 * the target's own top, layer by layer to the body's height on the base or the map's top layer, every
 * layer one batch split on refusal; then its corner cuts; then the objects, coatings first, each
 * left out at its item's limit, when its item is unknown, when it would not land where the body
 * puts it, or when the rules refuse it. An added object a standing check still flags is taken back
 * in the same stroke, and the stroke commits keeping what the post-stroke rules accept. With `seed`,
 * what landed is recorded in the same step as a group of the map (`core/model/placed-group.ts`).
 */
export function placeBlueprint(door: PasteDoor, body: BlueprintBody, p: BlueprintPlacement, seed?: PlacementSeed): BlueprintLaid {
  return heldBy(door, () => layNow(door, body, p, seed));
}

function layNow(door: PasteDoor, body: BlueprintBody, p: BlueprintPlacement, seed?: PlacementSeed): BlueprintLaid {
  const { state, registry } = door;
  const turned = orientBody(body, p);
  const { lays, base } = settledLays(door, turned, p.at);
  const priors = new Map(lays.filter((l) => l.verdict === 'lay').map((l) => {
    const t = getCell(state.cells, l.at.x, l.at.y)?.terrain;
    return [cellKey(l.at.x, l.at.y), t ? cloneTerrain(t) : null] as const;
  }));
  const sink = quietSink(door);
  let added: string[] = [];
  let capped = 0, unknown = 0;

  const stroke = door.beginStroke();
  try {
    const open = lays.filter((l) => l.verdict === 'lay');
    paintLayer(open.filter((l) => l.t.type === TerrainType.None).map((l) => l.at), TerrainType.Mountain, CLEARING_ELEVATION, (cmd) => sink.execute(cmd));
    for (const type of [TerrainType.Mountain, TerrainType.Water]) {
      const columns = open.filter((l) => l.t.type === type && l.islet !== 'cut').map((l) => ({ at: l.at, from: l.from, top: Math.min(ELEVATION_MAX, carriedMass(l.t)) }));
      buildColumns(columns, type, (cmd) => sink.execute(cmd));
    }
    layCarriedCuts(state, open.map((l) => ({ t: l.t, at: l.at, open: () => true })), (cmd) => sink.execute(cmd));

    const offered = objectOffers(state, turned, p.at, base, generateObjectId);
    unknown = offered.unknown;
    capped = offered.capped;
    for (const { obj, item } of offered.offers) {
      if (objectTakes(door, obj, item) && door.execute(placeObjectCommand(obj)).success) added.push(obj.id);
    }
    // Only what this stroke added is taken back, until what it added stands.
    for (;;) {
      const bad = new Set(standingViolations(state, registry, added).keys());
      if (bad.size === 0) break;
      for (const id of bad) sink.execute(removeObjectCommand({ id }));
      added = added.filter((id) => !bad.has(id));
    }
  } catch (err) {
    stroke.rollback();
    throw err;
  }
  stroke.commit();

  const placed = added.filter((id) => state.objects.has(id));
  const cells = lays.filter((l) => l.verdict === 'lay' && landed(state, l)).map((l) => l.at);
  const group = seed && (placed.length > 0 || cells.length > 0) ? withSkipped({
    id: seed.id ?? generateId('g'), blueprint: seed.blueprint, name: seed.name, origin: seed.origin,
    ...(seed.flip ? { flip: seed.flip } : null),
    frame: { x: p.at.x, y: p.at.y, w: turned.w, h: turned.h }, base,
    objects: placed.map((id) => clonePlacedObject(state.objects.get(id)!)),
    cells: cells.map((c): GroupCell => ({
      x: c.x, y: c.y, laid: cloneTerrain(getCell(state.cells, c.x, c.y)!.terrain ?? BARE_GROUND), prior: priors.get(cellKey(c.x, c.y)) ?? null,
    })),
  } satisfies PlacedGroup, turned) : undefined;
  // A placement that left no step records no group.
  if (group && stroke.size > 0) stroke.carry(GROUPS_RIDER, [...mapGroups(state).filter((g) => g.id !== group.id), group]);
  return {
    placed,
    cells,
    ...(group ? { group } : null),
    skips: {
      ground: lays.filter((l) => skipped(l) || (l.verdict === 'lay' && !landed(state, l))).length,
      objects: turned.objects.length - unknown - capped - placed.length,
      capped,
      unknown,
    },
  };
}

/** Lay `body` through `executor` on `state`, the map it edits, as a stroke group of its own inside whatever group the caller holds open. */
export function layBlueprintWith(
  executor: ReturnType<typeof createExecutor>, state: GridState, body: BlueprintBody, p: BlueprintPlacement,
): BlueprintLaid {
  const door = { state, registry: executor.getRegistry(), execute: (cmd: Command) => executor.execute(cmd), beginStroke: () => executor.beginStroke() };
  return placeBlueprint(door, body, p);
}

/** Lay `body` on `state`, a map the caller owns and no editor holds, mutating it in place under the default rules. */
export function layBlueprintDetached(state: GridState, body: BlueprintBody, p: BlueprintPlacement): void {
  layBlueprintWith(createExecutor(state, createDefaultRegistry()), state, body, p);
}
