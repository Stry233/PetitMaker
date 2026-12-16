/**
 * The walking world of a map: its drawn ground, what its placed objects draw, and its crossings as
 * decks. Which object is which is asked of the catalog's traits and roles, never of an id: a ramp
 * or a bridge is a crossing, ground cover is walked through, and everything else is its own shape.
 */
import type { GridState, PlacedObject } from '../../../../core/model/types';
import { isCrossing } from '../../../../core/model/catalog/traits';
import { hasLandmark, templateLandmark } from '../../../../core/model/planet/landmarks';
import { PLACEMENT_GRID } from '../../../../core/game/profile';
import { getCatalogItem, isWalkedThrough } from '../../../../state/catalog/catalog';
import { crossingRunsAlongX, objectRect } from '../../../../state/objects/object-geometry';
import { cellCornerWorld } from '../coords';
import { walkGround, WalkWorld } from './walk';
import { deckOf, type DeckFootprint, type GroundRect } from './walk-deck';
import { WalkShapes, type PlacedShape } from './walk-shapes';

/** An object's footprint on the ground, in world units. */
export function footprintOf(state: GridState, obj: PlacedObject): GroundRect {
  const r = objectRect(obj);
  const { width, height } = state.template;
  const a = cellCornerWorld(r.x, r.y, width, height, PLACEMENT_GRID), b = cellCornerWorld(r.x + r.w, r.y + r.h, width, height, PLACEMENT_GRID);
  return { minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z };
}

/** The middle of the landmark the map's template lays as its anchor, in world units; null on a
 *  map that lays none. */
export function anchorMiddle(state: GridState): { x: number; z: number } | null {
  const anchor = templateLandmark(state);
  if (!anchor || !hasLandmark(anchor)) return null;
  const at = footprintOf(state, anchor);
  return { x: (at.minX + at.maxX) / 2, z: (at.minZ + at.maxZ) / 2 };
}

/**
 * The walking world of `state`. `shapesOf` gives what the view draws for one object, as placed;
 * an object the view has no model for yet gives none, and a crossing without one is a straight
 * deck between the ground at its ends. `halls` are the footprints of the objects large enough to
 * be gone into.
 */
export function walkWorldOf(state: GridState, shapesOf: (obj: PlacedObject) => readonly PlacedShape[], halls: readonly GroundRect[] = []): WalkWorld {
  const groundAt = walkGround(() => state);
  const solid: PlacedShape[] = [], crossing: PlacedShape[] = [], footprints: DeckFootprint[] = [];
  for (const obj of state.objects.values()) {
    const item = getCatalogItem(obj.catalogId);
    if (!item || isWalkedThrough(item)) continue;
    if (isCrossing(item)) {
      crossing.push(...shapesOf(obj));
      footprints.push({ ...footprintOf(state, obj), alongX: crossingRunsAlongX(obj) });
    } else {
      solid.push(...shapesOf(obj));
    }
  }
  const crossingShapes = new WalkShapes(crossing);
  const dry = (x: number, z: number): number | null => { const g = groundAt(x, z); return g && !g.wet ? g.h : null; };
  const decks = footprints.map((fp) => deckOf(fp, (x, z) => crossingShapes.topsAt(x, z), dry));
  return new WalkWorld(groundAt, new WalkShapes(solid), crossingShapes, decks, halls);
}
