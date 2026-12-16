/*
 * The side yards of the dressing pass: beside each generated house whose region's kit names a yard
 * set (`KitSets.yards`, one kind drawn per region), one set a cell off one of the house's sides, opening the way its door does
 * with its open side level with the house's front, laid before the ground is read so the beds stand
 * round it. Every house of a region takes its yard on the same hand, seen from its door, drawn per
 * region, and the other hand is tried where the first cannot carry it; a side whose walk to the
 * house is paved takes none.
 * The door's own path stays clear, so a door stays on its road.
 */
import { fnv1a32 } from '../../../../../core/base/hash';
import type { Direction } from '../../../../../core/grid/directions';
import { getRotatedSize } from '../../../../../core/grid/footprint';
import type { Rect } from '../../../../../core/grid/rect';
import type { GridState, MacroCoord } from '../../../../../core/model/types';
import type { FurnishingTheme } from '../../../../../config/catalog/furnishing';
import { getCatalogItem } from '../../../../../state/catalog/catalog';
import { hasGate } from '../../../../../state/objects/object-geometry';
import { composeSet, type SetPlan } from '../../../../sets/compose';
import type { SetKind, SetRing } from '../../../../sets/recipes';
import type { AnchorPlan } from '../../places/anchors';
import { drawnFirst, layFirst, pavedIn, recentSeries, type SetLaying } from './lay-set';

/** A house a yard is asked for: its footprint, the side its door faces, its region and the kinds of
 *  set its region's kit names, the one drawn for the region first, with the themes its pieces come
 *  from. */
interface HouseYard {
  rect: Rect;
  facing: Direction;
  regionId: string;
  kinds: readonly SetKind[];
  themes: readonly FurnishingTheme[];
}

/** How far a yard may reach out from the house's side, and the walk left between them, in cells. */
const YARD_REACH = 5;
const YARD_GAP = 1;
/** The rings a yard lays: no lamp, since the street lights it, and no markers. */
const YARD_RINGS: readonly SetRing[] = ['core', 'riders', 'back', 'floor', 'frame', 'canopy'];
const YARD_SALT = 0x0f20d5e7;

/** The houses of `anchors` standing on `state` with a door, each with the yard sets `yardOf` names
 *  for its region, in plan order, the kind `seed` draws for the region first, so a region's houses
 *  take one kind; a house whose region names none is left out. */
export function houseYards(
  anchors: AnchorPlan, state: GridState, yardOf: (regionId: string) => { kinds: readonly SetKind[]; themes: readonly FurnishingTheme[] } | undefined,
  seed: number,
): HouseYard[] {
  const standing = new Set([...state.objects.values()].map((o) => `${o.catalogId}@${o.position.x},${o.position.y}`));
  const out: HouseYard[] = [];
  for (const p of anchors.placements) {
    const item = getCatalogItem(p.catalogId);
    const yard = yardOf(p.regionId);
    if (!item || !hasGate(item) || !yard || yard.kinds.length === 0 || !standing.has(`${p.catalogId}@${p.position.x},${p.position.y}`)) continue;
    const size = getRotatedSize(item, p.rotation);
    const kinds = drawnFirst(yard.kinds, fnv1a32(`yard-kind:${p.regionId}`, seed ^ YARD_SALT));
    out.push({ rect: { ...p.position, w: size.w, h: size.h }, facing: p.facing, regionId: p.regionId, kinds, themes: yard.themes });
  }
  return out;
}

/** Lay a yard beside every house of `yards`, on cells `open` accepts at the tier `tierAt` reads under
 *  the house, of the first of its kinds that stands; how many were laid. */
export function furnishYards(
  laying: SetLaying, yards: readonly HouseYard[], open: (x: number, y: number) => boolean,
  tierAt: (x: number, y: number) => number, seed: number,
): number {
  const recent = recentSeries();
  const paved = pavedIn(laying.place);
  let count = 0;
  for (const yard of yards) {
    const { rect, facing } = yard;
    const across = facing === 'south' || facing === 'north';
    const salt = fnv1a32(`yard:${yard.regionId}:${rect.x},${rect.y}`, seed ^ YARD_SALT);
    const tier = tierAt(rect.x, rect.y);
    const level = (x: number, y: number): boolean => open(x, y) && tierAt(x, y) === tier;
    // The house's own right hand, seen from inside it through the door, is its lower side (west or
    // north) when the door faces south or west.
    const right = fnv1a32(`yard:${yard.regionId}`, seed ^ YARD_SALT) % 2 === 0;
    const rightIsLow = facing === 'south' || facing === 'west';
    const first = right === rightIsLow;
    // A side whose walk to the house is paved would stand the yard across a path from its house.
    const sides = [first, !first].filter((low) => walkCells(yard, low).every((c) => !paved(c.x, c.y)));
    if (sides.length === 0) continue;
    const avoidSeries = recent.avoid();
    for (const kind of yard.kinds) {
      const plans = composeSet({
        kind, room: across ? { w: YARD_REACH, h: rect.h } : { w: rect.w, h: YARD_REACH }, opens: facing,
        themes: yard.themes, avoidSeries, rings: YARD_RINGS, seed: salt,
      });
      const tries = plans.flatMap((plan) => sides.map((low) => ({ plan, at: besideHouse(yard, plan, low), axis: across ? 'x' as const : 'y' as const })));
      if (!layFirst(laying, () => level, tries)) continue;
      count++;
      recent.note(plans[0]!.series);
      break;
    }
  }
  return count;
}

/** The cells of the walk between `yard`'s house and a yard off its lower side when `low`, else off
 *  the other, along the house's whole depth. */
function walkCells({ rect, facing }: HouseYard, low: boolean): MacroCoord[] {
  const out: MacroCoord[] = [];
  if (facing === 'south' || facing === 'north') {
    const x = low ? rect.x - YARD_GAP : rect.x + rect.w + YARD_GAP - 1;
    for (let y = rect.y; y < rect.y + rect.h; y++) out.push({ x, y });
  } else {
    const y = low ? rect.y - YARD_GAP : rect.y + rect.h + YARD_GAP - 1;
    for (let x = rect.x; x < rect.x + rect.w; x++) out.push({ x, y });
  }
  return out;
}

/** Where `plan`'s frame stands beside `yard`'s house: off its lower side (west or north) when `low`,
 *  else off the other, with the set's open side level with the house's front. */
function besideHouse({ rect, facing }: HouseYard, plan: SetPlan, low: boolean): MacroCoord {
  if (facing === 'south' || facing === 'north') {
    const x = low ? rect.x - YARD_GAP - plan.w : rect.x + rect.w + YARD_GAP;
    return { x, y: facing === 'south' ? rect.y + rect.h - plan.h : rect.y };
  }
  const y = low ? rect.y - YARD_GAP - plan.h : rect.y + rect.h + YARD_GAP;
  return { x: facing === 'east' ? rect.x + rect.w - plan.w : rect.x, y };
}
