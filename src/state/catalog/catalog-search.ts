/** Catalog search: fuzzy scoring of the offered items' names, aliases, game words, kinds, colours and
 *  category words. */
import type { CategoryId, CatalogItem } from '../../core/model/types';
import type { FurnishingPart } from '../../core/model/catalog/furnishing';
import type { CatalogEntry, MainColor } from '../../config/catalog/catalog-entry';
import { type Locale } from '../../core/model/locale';
import { fold, foldedEquals, foldedScore, isLiteralMatch, tierAndBonus, writtenWithoutSpaces, MAX_BONUS } from '../../core/base/fuzzy';
import { getAllItems } from './catalog';

/** The words a search may use for a category, supplied by the caller in its own locale. */
export type CategoryTerms = (category: CategoryId) => readonly string[];

/** The words a search may use for what an item is and how it looks, supplied by the caller in its own
 *  locale: a category's words narrow a query of several words and never answer a lone one, while a
 *  furnishing part's words and a main colour's find their items alone. */
export interface SearchTerms {
  category: CategoryTerms;
  part: (part: FurnishingPart) => readonly string[];
  color: (color: MainColor) => readonly string[];
}

/** Without a supplier a category answers to its own id, the English word, and a part and a colour to
 *  theirs. */
const idTerms: SearchTerms = { category: (category) => [category], part: (part) => [part], color: (color) => [color] };

interface SearchEntry {
  item: CatalogEntry;
  /** Name in the active locale, then English — a query in one language still finds an item only
   *  translated into the other. Scored in the name band, ahead of every other facet (see `reweight`). */
  nameFields: readonly string[];
  /** Authored alternate names (`CatalogEntry.aliases`): nicknames, material/colour words, common
   *  names a person would type that the item's own name doesn't carry. */
  aliasFields: readonly string[];
  /** The game's own words for the item (`CatalogEntry.gameWords`). */
  gameFields: readonly string[];
}

/** The categories, furnishing parts and main colours the offered items carry: the keys whose words a
 *  search may read. */
interface Keys {
  categories: readonly CategoryId[];
  parts: readonly FurnishingPart[];
  colors: readonly MainColor[];
}

/** The offered items' search entries per locale and the keys they carry, keyed by the offered list they were built from. */
const searchIndex = new WeakMap<readonly CatalogEntry[], { keys: Keys; byLocale: Map<Locale, SearchEntry[]> }>();

function indexFor(): { keys: Keys; byLocale: Map<Locale, SearchEntry[]> } {
  const items = getAllItems();
  let index = searchIndex.get(items);
  if (!index) {
    const keys: Keys = {
      categories: [...new Set(items.map((item) => item.category))],
      parts: [...new Set(items.flatMap((item) => (item.furnishing ? [item.furnishing.part] : [])))],
      colors: [...new Set(items.flatMap((item) => item.mainColors ?? []))],
    };
    index = { keys, byLocale: new Map() };
    searchIndex.set(items, index);
  }
  return index;
}

function indexForLocale(locale: Locale): SearchEntry[] {
  const items = getAllItems();
  const { byLocale } = indexFor();
  let entries = byLocale.get(locale);
  if (!entries) {
    // Offered items only: landmarks and disabled items are never search results.
    // Every field folded once here, never per keystroke (`foldedScore`).
    entries = items.map((item) => ({
      item,
      nameFields: [item.name[locale] ?? item.name.en, item.name.en].map(fold),
      aliasFields: (item.aliases ?? []).map(fold),
      gameFields: (item.gameWords ?? []).map(fold),
    }));
    byLocale.set(locale, entries);
  }
  return entries;
}

/**
 * A field match is reweighted by which kind of field produced it before two items are ever
 * compared, so a match on an item's own catalogued name outranks a match reached only through
 * another item's alias even when the alias's raw coverage is better — "red" hitting the whole of
 * a short alias ("red") scores a higher raw coverage bonus than "red" hitting the first word of a
 * longer name ("Red Sunflower"), which on raw score alone puts an aliased apple tree above the
 * flower actually named for the colour. Disjoint bonus bands per field type settle it
 * unconditionally within a tier: alias tops out at `ALIAS_BONUS_CAP`, name starts strictly above at
 * `NAME_BONUS_FLOOR`. Both bands stay under `MAX_BONUS`, so the tier itself (word-start substring
 * / mid-word substring / subsequence — `core/base/fuzzy.ts`) still dominates everything: a name match can
 * never leapfrog into a higher tier than its own text quality earned.
 */
const ALIAS_BONUS_CAP = 400_000;
const NAME_BONUS_FLOOR = 500_000;

function reweight(rawScore: number, isName: boolean): number {
  const { tier, bonus } = tierAndBonus(rawScore);
  const share = bonus / MAX_BONUS; // 0..1, however the raw bonus was earned
  return isName
    ? tier + NAME_BONUS_FLOOR + Math.round(share * (MAX_BONUS - NAME_BONUS_FLOOR))
    : tier + Math.round(share * ALIAS_BONUS_CAP);
}

/** A query term as it was typed, and trimmed and folded as `foldedScore` takes it. */
interface Term { typed: string; folded: string }

const termOf = (typed: string): Term => ({ typed, folded: fold(typed.trim()) });

/** The best reweighted score of `term` over `fields`, each already folded; `literal` takes only a term
 *  standing in a field as written (`isLiteralMatch`), so a word list of kinds, colours or the game's
 *  words never answers to letters scattered through it ("banc" in "blanc") or a word buried in another
 *  ("tree" in "street"). */
function bestOf(term: Term, fields: readonly string[], isName: boolean, literal = false): number | null {
  let best: number | null = null;
  for (const field of fields) {
    const score = foldedScore(term.folded, field);
    if (score === null || (literal && !isLiteralMatch(score, term.typed))) continue;
    const weighted = reweight(score, isName);
    if (best === null || weighted > best) best = weighted;
  }
  return best;
}

/** Each term's score against one set of facet words (a category's, a part's or a colour's), `null`
 *  where it misses; scored once per search for each key, never once per item. */
type FacetScores<K> = (key: K) => readonly (number | null)[];

function facetScores<K>(terms: readonly Term[], words: (key: K) => readonly string[], literal: boolean): FacetScores<K> {
  const byKey = new Map<K, readonly (number | null)[]>();
  return (key) => {
    let scores = byKey.get(key);
    if (!scores) {
      const list = words(key).map(fold);
      scores = terms.map((term) => bestOf(term, list, false, literal));
      byKey.set(key, scores);
    }
    return scores;
  };
}

/** `facetScores` where, in a script written without spaces, a term some key of `keys` lists whole
 *  answers only to the keys listing it whole: "粉红色" holds "红" but is pink, not red. Colours take
 *  it, since a colour's compound names another colour; a kind's compound is a kind of it ("长椅" a
 *  "椅"), so kinds keep every word a term stands in. */
function wholeFirstScores<K>(terms: readonly Term[], words: (key: K) => readonly string[], keys: readonly K[]): FacetScores<K> {
  const scores = facetScores(terms, words, true);
  const listsWhole = (key: K, term: string) => words(key).some((word) => foldedEquals(word, term));
  const whole = terms.map(({ typed }) => writtenWithoutSpaces(typed) && keys.some((key) => listsWhole(key, typed)));
  const byKey = new Map<K, readonly (number | null)[]>();
  return (key) => {
    let kept = byKey.get(key);
    if (!kept) {
      kept = scores(key).map((score, i) => (whole[i] && !listsWhole(key, terms[i]!.typed) ? null : score));
      byKey.set(key, kept);
    }
    return kept;
  };
}

/** Each key's words read once per search, however often the scoring and the unspaced reading ask. */
function readOnce<K>(words: (key: K) => readonly string[]): (key: K) => readonly string[] {
  const read = new Map<K, readonly string[]>();
  return (key) => {
    let list = read.get(key);
    if (!list) { list = words(key); read.set(key, list); }
    return list;
  };
}

interface Facets {
  /** Absent for a single-term query: a category word alone must never widen it (see `scoreAllTerms`). */
  category: FacetScores<CategoryId> | null;
  part: FacetScores<FurnishingPart>;
  color: FacetScores<MainColor>;
}

const better = (a: number | null, b: number | null): number | null => (b !== null && (a === null || b > a) ? b : a);

/** An item's score against a whole (already-tokenized) query and, to break ties, the part of it its own
 *  name earned: every term must match some facet (and across terms, "red tree" is a red thing that is
 *  also a tree, not either alone), and the item's score is the sum of each term's own best facet score.
 *  The name fields sit in the name band and every other facet (aliases, game words, the item's
 *  furnishing part, its main colours, its category) in the alias band (`reweight`), so a name match
 *  outranks them on a tie of tier, and among items tied on score the one whose name matched comes first.
 *  The game's words, a part's and a colour's answer only to a term standing in them as written.
 *
 *  The category facet only opens up once there's more than one term: left open, a bare category
 *  word (e.g. "bridge") would match every item of that category instead of only the ones actually
 *  named for it (pinned: the object shelf's "bridge" search means "named Bridge", and the category
 *  tab already covers "is a Bridge"). A part's or a colour's word is what the item is or how it looks,
 *  so it answers alone: "lamp" finds the lamps. */
function scoreAllTerms(terms: readonly Term[], entry: SearchEntry, facets: Facets): { score: number; named: number } | null {
  const category = facets.category ? facets.category(entry.item.category) : null;
  const part = entry.item.furnishing ? facets.part(entry.item.furnishing.part) : null;
  const colors = (entry.item.mainColors ?? []).map((color) => facets.color(color));
  let score = 0;
  let named = 0;
  for (const [i, term] of terms.entries()) {
    const name = bestOf(term, entry.nameFields, true);
    let best = better(name, bestOf(term, entry.aliasFields, false));
    best = better(best, bestOf(term, entry.gameFields, false, true));
    if (category) best = better(best, category[i]!);
    if (part) best = better(best, part[i]!);
    for (const color of colors) best = better(best, color[i]!);
    if (best === null) return null;
    score += best;
    named += name ?? 0;
  }
  return { score, named };
}

function tokenize(query: string): string[] {
  return query.split(/\s+/).filter(Boolean);
}

/** An unspaced query in a script written without spaces read as the category, kind and colour words it
 *  holds, longest first, each the term it stands for, with every run between them a term of its own:
 *  "赤いベンチ" as "赤い" and "ベンチ", "红花" as "红" and "花". `null` where it holds none. */
function listedWordsIn(query: string, words: readonly string[]): string[] | null {
  const taken: { at: number; end: number }[] = [];
  const free = (at: number, end: number) => taken.every((t) => end <= t.at || at >= t.end);
  const folded = fold(query);
  for (const word of [...new Set(words.map((w) => fold(w.trim())))].filter(Boolean).sort((a, b) => b.length - a.length)) {
    for (let at = folded.indexOf(word); at !== -1; at = folded.indexOf(word, at + 1)) {
      if (free(at, at + word.length)) taken.push({ at, end: at + word.length });
    }
  }
  if (!taken.length) return null;
  taken.sort((a, b) => a.at - b.at);
  const pieces: string[] = [];
  let from = 0;
  for (const t of taken) {
    if (t.at > from) pieces.push(folded.slice(from, t.at));
    pieces.push(folded.slice(t.at, t.end));
    from = t.end;
  }
  if (from < folded.length) pieces.push(folded.slice(from));
  return pieces;
}

/** Every catalog item matching every whitespace-separated term in `query`, across its name (active
 *  locale or English), its authored aliases, the game's words for it, and the words `terms` supplies
 *  for its furnishing part, its main colours and its category, best score first (ties keep catalog
 *  order; `Array.sort` is stable). An empty or whitespace-only query returns no items, not all of them.
 *
 *  A script written without spaces runs its words together, so "red bench" typed as one unspaced word
 *  must find what the spaced pair finds. If such a query matches nothing whole, it is read again as
 *  the listed words it holds (`listedWordsIn`). This fires only on a total miss: a real whole-name
 *  match (e.g. "cherry blossom", a single flower) already succeeds on the first pass and is never split. */
export function searchCatalog(query: string, locale: Locale, terms: SearchTerms = idTerms): CatalogItem[] {
  const q = query.trim();
  if (!q) return [];
  const { keys } = indexFor();
  const words = { category: readOnce(terms.category), part: readOnce(terms.part), color: readOnce(terms.color) };
  const rank = (typed: readonly string[]): CatalogItem[] => {
    const query = typed.map(termOf);
    const facets: Facets = {
      category: query.length > 1 ? facetScores(query, words.category, false) : null,
      part: facetScores(query, words.part, true),
      color: wholeFirstScores(query, words.color, keys.colors),
    };
    const scored: Array<{ item: CatalogItem; score: number; named: number }> = [];
    for (const entry of indexForLocale(locale)) {
      const hit = scoreAllTerms(query, entry, facets);
      if (hit) scored.push({ item: entry.item, ...hit });
    }
    scored.sort((a, b) => b.score - a.score || b.named - a.named);
    return scored.map((r) => r.item);
  };
  const tokens = tokenize(q);
  const results = rank(tokens);
  if (results.length > 0 || tokens.length > 1 || !writtenWithoutSpaces(q)) return results;
  const vocabulary = [...keys.categories.flatMap(words.category), ...keys.parts.flatMap(words.part), ...keys.colors.flatMap(words.color)];
  const pieces = listedWordsIn(q, vocabulary);
  return pieces && pieces.length > 1 ? rank(pieces) : [];
}
