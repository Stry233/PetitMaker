/*
 * Which catalog items a set may draw a part from, in the order it prefers them: its own series first,
 * then the series of the same themes in registry order, then pieces of no series, each tier in
 * catalog order. An item added to the catalog can still move a generated map: it may let another
 * series qualify for a set, or join the tier a set draws from.
 */
import type { Rng } from '../../core/base/rng';
import type { FurnishingPart } from '../../core/model/furnishing';
import { FURNITURE_SERIES, type FurnishingTheme } from '../../config/catalog/furnishing';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { getAllItems, getPlaceableWhere } from '../../state/catalog';

/** The series a set draws from, and the themes its other pieces come from. */
export interface SeriesChoice {
  readonly series: string | null;
  readonly themes: readonly FurnishingTheme[];
}

/** The placeable furnishing pieces by part, each list in catalog order, and each piece's place in it. */
interface Pools { readonly byPart: ReadonlyMap<FurnishingPart, readonly CatalogEntry[]>; readonly rank: ReadonlyMap<CatalogEntry, number> }

/** The pools of each catalog, keyed by its item list, which stays one array until the catalog changes. */
const poolsOf = new WeakMap<readonly CatalogEntry[], Pools>();

/** A set turns its pieces by quarters, so it takes only an item that turns or whose footprint is square. */
function pools(): Pools {
  const all = getAllItems();
  const hit = poolsOf.get(all);
  if (hit) return hit;
  const items = getPlaceableWhere((i) => !!i.furnishing && (i.rotatable || i.width === i.height));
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
  const kin = FURNITURE_SERIES
    .filter((s) => s.id !== choice.series && s.themes.some((t) => choice.themes.includes(t)))
    .flatMap((s) => fitting.filter((i) => i.furnishing!.series === s.id));
  const plain = fitting.filter((i) => i.furnishing!.series === undefined);
  return [own, kin, plain].filter((tier) => tier.length > 0);
}

/**
 * The series a set of `themes` draws, chosen by `rng` among those holding a piece of every part
 * `needs` lists, never one of `avoid`; null when none does, and the set then draws each part from the
 * themes' pieces alone.
 */
export function chooseSeries(
  needs: readonly (readonly FurnishingPart[])[], themes: readonly FurnishingTheme[], avoid: readonly string[], rng: Rng,
): string | null {
  const holding = holdingSeries(needs, themes).filter((s) => !avoid.includes(s.id));
  return holding.length > 0 ? rng.pick(holding).id : null;
}

/** The series of `themes` holding a piece of every part `needs` lists, in registry order. */
export function holdingSeries(needs: readonly (readonly FurnishingPart[])[], themes: readonly FurnishingTheme[]): (typeof FURNITURE_SERIES)[number][] {
  const pooled = needs.map(itemsOf);
  return FURNITURE_SERIES.filter((s) => s.themes.some((t) => themes.includes(t))
    && pooled.every((items) => items.some((i) => i.furnishing!.series === s.id)));
}
