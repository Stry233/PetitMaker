/*
 * Which catalog items a set may draw a part from, in the order it prefers them: its own series first,
 * then pieces of no series, then each other series of the same themes on its own in registry order,
 * so a part its series lacks is filled with a plain piece before another series' piece, and from one
 * other series where it must be; each tier in catalog order. An item added to the catalog can still
 * move a generated map: it may let another series qualify for a set, or join the tier a set draws from.
 */
import type { Rng } from '../../core/base/rng';
import type { FurnishingPart } from '../../core/model/catalog/furnishing';
import { FURNITURE_SERIES, type FurnishingTheme } from '../../config/catalog/furnishing';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { getAllItems, getPlaceableWhere } from '../../state/catalog/catalog';

/** The series a set draws from, and the themes its other pieces come from. */
export interface SeriesChoice {
  readonly series: string | null;
  readonly themes: readonly FurnishingTheme[];
}

/** The placeable furnishing pieces by part, each list in catalog order, and each piece's place in it. */
interface Pools { readonly byPart: ReadonlyMap<FurnishingPart, readonly CatalogEntry[]>; readonly rank: ReadonlyMap<CatalogEntry, number> }

/** The pools of each catalog, keyed by its item list, which stays one array until the catalog changes. */
const poolsOf = new WeakMap<readonly CatalogEntry[], Pools>();

/** A set turns its pieces by quarters, so it takes only an item that turns or whose footprint is square,
 *  and none whose load is unknown, which would leave the map's load understated. */
function pools(): Pools {
  const all = getAllItems();
  const hit = poolsOf.get(all);
  if (hit) return hit;
  const items = getPlaceableWhere((i) => !!i.furnishing && !i.loadUnknown && (i.rotatable || i.width === i.height));
  const byPart = new Map<FurnishingPart, CatalogEntry[]>();
  for (const i of items) byPart.set(i.furnishing!.part, [...(byPart.get(i.furnishing!.part) ?? []), i]);
  const made = { byPart, rank: new Map(items.map((i, k) => [i, k] as const)) };
  poolsOf.set(all, made);
  return made;
}

/** The items of `parts`, in catalog order. */
function itemsOf(parts: readonly FurnishingPart[]): CatalogEntry[] {
  const { byPart, rank } = pools();
  const out = parts.flatMap((part) => byPart.get(part) ?? []);
  return parts.length > 1 ? out.sort((a, b) => rank.get(a)! - rank.get(b)!) : out;
}

/** The items of `parts` a set may draw, as tiers in preference order; an empty tier is left out. */
export function pieceTiers(parts: readonly FurnishingPart[], choice: SeriesChoice): CatalogEntry[][] {
  const fitting = itemsOf(parts);
  const own = fitting.filter((i) => choice.series !== null && i.furnishing!.series === choice.series);
  const plain = fitting.filter((i) => i.furnishing!.series === undefined);
  const kin = FURNITURE_SERIES
    .filter((s) => s.id !== choice.series && s.themes.some((t) => choice.themes.includes(t)))
    .map((s) => fitting.filter((i) => i.furnishing!.series === s.id));
  return [own, plain, ...kin].filter((tier) => tier.length > 0);
}

/**
 * The series a set of `themes` draws, chosen by `rng` among those holding a piece of every part
 * `needs` lists and, of those, holding pieces for the most of `wants` (the parts of the set's other
 * steps), so the set draws as many of its pieces from its series as any series could give it; never
 * one of `avoid`. Null when none holds `needs`, and the set then draws each part from the plain pieces
 * and the themes' series.
 */
export function chooseSeries(
  needs: readonly (readonly FurnishingPart[])[], themes: readonly FurnishingTheme[], avoid: readonly string[], rng: Rng,
  wants: readonly (readonly FurnishingPart[])[] = [],
): string | null {
  const holding = holdingSeries(needs, themes).filter((s) => !avoid.includes(s.id));
  const pooled = wants.map(itemsOf);
  const held = (id: string): number => pooled.filter((items) => items.some((i) => i.furnishing!.series === id)).length;
  const most = Math.max(0, ...holding.map((s) => held(s.id)));
  const best = holding.filter((s) => held(s.id) === most);
  return best.length > 0 ? rng.pick(best).id : null;
}

/** The series of `themes` holding a piece of every part `needs` lists, in registry order. */
export function holdingSeries(needs: readonly (readonly FurnishingPart[])[], themes: readonly FurnishingTheme[]): (typeof FURNITURE_SERIES)[number][] {
  const pooled = needs.map(itemsOf);
  return FURNITURE_SERIES.filter((s) => s.themes.some((t) => themes.includes(t))
    && pooled.every((items) => items.some((i) => i.furnishing!.series === s.id)));
}
