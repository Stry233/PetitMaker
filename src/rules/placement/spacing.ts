/**
 * Spacing between items that carry `exclusionRadius`: which two items are spaced and by how much,
 * what stands too close to a footprint, and which of a pair gives way. The trait's validator and
 * the generators and repairs that must foresee its refusal ask here.
 */
import type { CatalogItem, GridState, MacroCoord } from '../../core/model/types';
import { footprintCells } from '../../core/grid/footprint';
import { rectGap, type Rect } from '../../core/grid/rect';
import { findTrait, spacesFrom } from '../../core/model/catalog/traits';
import { getAllItems, itemRole } from '../../state/catalog/catalog';
import { entriesNear, getObjectIndex } from '../../state/objects/object-index';
import type { RuleMessageKey } from '../messages';

let widest: { items: readonly CatalogItem[]; radius: number } | undefined;

/** The largest `exclusionRadius` the catalog holds: how far a neighbour's own spacing reaches. */
export function widestExclusion(): number {
  const items = getAllItems();
  if (widest?.items !== items) {
    let radius = 0;
    for (const i of items) radius = Math.max(radius, findTrait(i, 'exclusionRadius')?.radius ?? 0);
    widest = { items, radius };
  }
  return widest.radius;
}

/**
 * The open cells `a` and `b` keep between their footprints: the larger `exclusionRadius` of the two,
 * or 0 when either carries none or names roles to space from (`from`) that the other's is not among.
 */
function pairSpacing(a: CatalogItem, b: CatalogItem): number {
  const ours = findTrait(a, 'exclusionRadius');
  const theirs = findTrait(b, 'exclusionRadius');
  if (!ours || !theirs || !spacesFrom(ours, itemRole(b)) || !spacesFrom(theirs, itemRole(a))) return 0;
  return Math.max(ours.radius, theirs.radius);
}

/** Whether the item refuses another of its kind beside it, so a row of it is a row of refusals;
 *  false for a missing item. */
export const refusesOwnNeighbour = (item: CatalogItem | undefined | null): boolean => !!item && pairSpacing(item, item) > 0;

/**
 * The `exclusionRadius` test: the standing objects (other than `selfId`) that `item` is spaced from
 * (`pairSpacing`) and that stand nearer `rect` than that spacing, their footprints, and the first
 * pair's message and spacing; null when `item` carries no radius or nothing is too close. A generator
 * that must foresee the refusal asks this.
 */
export function spacingClash(
  state: GridState, item: CatalogItem, rect: Rect, selfId?: string,
): { offenders: MacroCoord[]; message: RuleMessageKey; n: number } | null {
  const own = findTrait(item, 'exclusionRadius');
  if (!own) return null;
  const reach = Math.max(own.radius, widestExclusion());
  const near = entriesNear(getObjectIndex(state), { x: rect.x - reach, y: rect.y - reach, w: rect.w + 2 * reach, h: rect.h + 2 * reach });
  const offenders: MacroCoord[] = [];
  let first: { message: RuleMessageKey; n: number } | null = null;
  for (const e of near) {
    if (!e.item || e.obj.id === selfId) continue;
    const need = pairSpacing(item, e.item);
    if (rectGap(rect, e.rect) >= need) continue;
    offenders.push(...footprintCells(e.rect.x, e.rect.y, e.rect.w, e.rect.h));
    first ??= { message: spacingMessage(item, e.item), n: need };
  }
  return first && { offenders, ...first };
}

/**
 * Whether `item` standing at `rect` is the one of a spaced pair that gives way: it stands too close
 * to an object it is spaced from only because its own trait names roles (`from`), where the other
 * spaces from every carrier. A repair moves the one that gives way and leaves the other standing.
 */
export function yieldsSpacing(state: GridState, item: CatalogItem, rect: Rect, selfId?: string): boolean {
  const own = findTrait(item, 'exclusionRadius');
  if (!own?.from) return false;
  const reach = Math.max(own.radius, widestExclusion());
  const near = entriesNear(getObjectIndex(state), { x: rect.x - reach, y: rect.y - reach, w: rect.w + 2 * reach, h: rect.h + 2 * reach });
  return near.some((e) => !!e.item && e.obj.id !== selfId
    && !findTrait(e.item, 'exclusionRadius')?.from && rectGap(rect, e.rect) < pairSpacing(item, e.item));
}

/** The refusal two spaced items too close give: two homes, a home and a tree, a facility and a home
 *  or facility, a facility and a tree, or two of one kind. */
function spacingMessage(a: CatalogItem, b: CatalogItem): RuleMessageKey {
  const roles = new Set([itemRole(a), itemRole(b)]);
  if (roles.has('amenity')) return roles.has('canopy') ? 'error.building_tree_too_close' : 'error.building_too_close';
  if (roles.size === 1 && roles.has('home')) return 'error.house_too_close';
  if (roles.has('home') && roles.has('canopy')) return 'error.house_tree_too_close';
  return 'error.too_close_same_kind';
}
