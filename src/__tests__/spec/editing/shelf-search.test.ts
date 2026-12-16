/**
 * The object shelf's search: an item answers to what it is, its main colours and the game's own words
 * for it, in every locale, alongside its names and aliases, and a name match still ranks first. The
 * words come from the locale tables, which own them.
 */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { foldedIncludes, fuzzyScore, writtenWithoutSpaces } from '../../../core/base/fuzzy';
import { getAllItems } from '../../../state/catalog/catalog';
import { shelfItems } from '../../../state/catalog/object-shelf-view';
import { catalogSearchTerms } from '../../../i18n/terms/search-terms';
import { translateFor } from '../../../i18n/context';
import { LOCALES, type Locale } from '../../../core/model/locale';
import type { FurnishingPart } from '../../../core/model/catalog/furnishing';
import type { CatalogEntry, MainColor } from '../../../config/catalog/catalog-entry';
import { CATEGORY_BY_ID } from '../../../config/catalog/categories';

/** The shelf's results for `query`, as the catalog entries the search reads. */
const search = (query: string, locale: Locale): CatalogEntry[] => {
  const entries = new Map(getAllItems().map((item) => [item.id, item]));
  return shelfItems(query, 'all', locale, catalogSearchTerms(locale)).map((item) => entries.get(item.id)!);
};
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
/** The items the shelf offers, which a search may return. */
const shelved = () => getAllItems().filter((item) => !!CATEGORY_BY_ID.get(item.category)?.placement);
const ofPart = (...parts: FurnishingPart[]) => ids(shelved().filter((item) => item.furnishing && parts.includes(item.furnishing.part)));
const ofColor = (color: MainColor) => ids(shelved().filter((item) => item.mainColors?.includes(color)));

type Key = Parameters<typeof translateFor>[1];
const partKey = (part: FurnishingPart) => `catalog.terms_part_${part.replace(/-/g, '_')}` as Key;
const colorKey = (color: MainColor) => `catalog.terms_color_${color}` as Key;
/** The words of a list in `locale`, in the order it gives them. */
const listed = (locale: Locale, key: Key) => translateFor(locale, key).split(/[,，、]/).map((word) => word.trim()).filter(Boolean);
const firstWord = (locale: Locale, key: Key) => listed(locale, key)[0]!;
/** The first word every list of `parts` holds in `locale`. */
const sharedWord = (locale: Locale, ...parts: FurnishingPart[]) =>
  listed(locale, partKey(parts[0]!)).find((word) => parts.every((part) => listed(locale, partKey(part)).includes(word)))!;
const partsShelved = () => [...new Set(shelved().flatMap((item) => (item.furnishing ? [item.furnishing.part] : [])))];
const colorsShelved = () => [...new Set(shelved().flatMap((item) => item.mainColors ?? []))];

/** Whether every result whose name in `locale` (or English) holds `word` comes before every result whose name does not. */
function namedFirst(results: readonly { name: Record<string, string | undefined> }[], word: string, locale: Locale): boolean {
  const named = results.map((item) => foldedIncludes(item.name[locale] ?? item.name.en!, word) || foldedIncludes(item.name.en!, word));
  return named.indexOf(false) === -1 || named.lastIndexOf(true) < named.indexOf(false);
}

describe('the shelf search', () => {
  spec('EDIT-89', 'takes a kind word only from a word\'s start in a spaced script: "tree" finds no street furniture by its kind', () => {
    const streetFurniture = shelved().filter((item) => item.furnishing?.part === 'street-fixture' && !foldedIncludes(item.name.en!, 'tree'));
    expect(streetFurniture.length).toBeGreaterThan(0);
    expect(ids(search('tree', 'en'))).not.toEqual(expect.arrayContaining([streetFurniture[0]!.id]));
    // In a script written without spaces a word stands anywhere inside a longer one: the street lamp's word ends in one.
    const tail = [...firstWord('zh', partKey('street-lamp'))].at(-1)!;
    expect(ids(search(tail, 'zh'))).toEqual(expect.arrayContaining(ofPart('street-lamp')));
  });

  spec('EDIT-89', 'finds every item of a kind by one word a player types for it, in Chinese, English, Russian and Japanese', () => {
    const lamps = ['floor-lamp', 'street-lamp', 'table-lamp'] as const;
    expect(ids(search(firstWord('zh', partKey('street-lamp')), 'zh'))).toEqual(expect.arrayContaining(ofPart('street-lamp')));
    expect(ids(search(sharedWord('en', ...lamps), 'en'))).toEqual(expect.arrayContaining(ofPart(...lamps)));
    expect(ids(search(firstWord('ru', partKey('bench')), 'ru'))).toEqual(expect.arrayContaining(ofPart('bench')));
    expect(ids(search(sharedWord('ja', ...lamps), 'ja'))).toEqual(expect.arrayContaining(ofPart(...lamps)));
    expect(ofPart('street-lamp').length).toBeGreaterThan(1);
  });

  spec('EDIT-89', 'finds every item of each kind and each colour by every one-word entry of its list, in every locale', () => {
    // An entry of several words is typed as several words, each matched on its own.
    const single = (locale: Locale, key: Key) => listed(locale, key).filter((word) => !/\s/.test(word));
    for (const locale of LOCALES) {
      for (const part of partsShelved()) {
        for (const word of single(locale, partKey(part))) expect(ids(search(word, locale)), `${locale} ${word}`).toEqual(expect.arrayContaining(ofPart(part)));
      }
      for (const color of colorsShelved()) {
        for (const word of single(locale, colorKey(color))) expect(ids(search(word, locale)), `${locale} ${word}`).toEqual(expect.arrayContaining(ofColor(color)));
      }
    }
  });

  spec('EDIT-89', 'finds every water feature, pond and fountain alike, by each word of its kind\'s list, in every locale, by words their names lack', () => {
    const waterFeatures = shelved().filter((item) => item.furnishing?.part === 'fountain');
    expect(waterFeatures.length).toBeGreaterThan(1);
    for (const locale of LOCALES) {
      const words = listed(locale, partKey('fountain'));
      expect(words.length, locale).toBeGreaterThan(1);
      for (const word of words) expect(ids(search(word, locale)), `${locale} ${word}`).toEqual(expect.arrayContaining(ids(waterFeatures)));
      // Some word finds an item whose names hold none of it: the kind answers, not the name.
      const unnamed = (word: string) => waterFeatures.some((item) => ![item.name[locale] ?? '', item.name.en].some((name) => foldedIncludes(name, word)));
      expect(words.some(unnamed), locale).toBe(true);
    }
  });

  spec('EDIT-89', 'finds no item of another colour alone by a colour word standing inside that colour\'s own word, in a script written without spaces', () => {
    const colors = colorsShelved();
    for (const locale of LOCALES.filter((l) => writtenWithoutSpaces(firstWord(l, colorKey('red'))))) {
      // Whether `word` finds `item` by its names or aliases, which answer to letters in order, or by its game or kind words.
      const own = (item: CatalogEntry, word: string) => [item.name[locale] ?? '', item.name.en, ...(item.aliases ?? [])].some((text) => fuzzyScore(word, text) !== null)
        || [...(item.gameWords ?? []), ...(item.furnishing ? [locale, 'en' as const].flatMap((l) => listed(l, partKey(item.furnishing!.part))) : [])].some((text) => foldedIncludes(text, word));
      for (const color of colors) {
        for (const word of listed(locale, colorKey(color))) {
          const strays = search(word, locale).filter((item) => !(item.mainColors ?? []).some((c) => c === color || listed(locale, colorKey(c)).includes(word))
            && !own(item, word));
          expect(ids(strays), `${locale} ${word}`).toEqual([]);
        }
      }
    }
  });

  spec('EDIT-89', 'reads an unspaced query in a script written without spaces as the kind and colour words it holds, in either order', () => {
    const shelf = shelved();
    for (const locale of LOCALES.filter((l) => writtenWithoutSpaces(firstWord(l, colorKey('red'))))) {
      const pairs: [MainColor, FurnishingPart][] = [];
      for (const color of colorsShelved()) {
        const part = shelf.find((item) => item.furnishing && item.mainColors?.includes(color))?.furnishing?.part;
        if (part) pairs.push([color, part]);
      }
      expect(pairs.length, locale).toBeGreaterThan(3);
      for (const [color, part] of pairs) {
        for (const colorWord of listed(locale, colorKey(color))) {
          const kind = firstWord(locale, partKey(part));
          const spaced = ids(search(`${colorWord} ${kind}`, locale));
          expect(spaced.length, `${locale} ${colorWord} ${kind}`).toBeGreaterThan(0);
          for (const query of [colorWord + kind, kind + colorWord]) {
            // A query an item's own name or alias answers to whole keeps that answer, as any search does.
            const found = search(query, locale);
            const named = found.every((item) => [item.name[locale] ?? '', item.name.en, ...(item.aliases ?? [])].some((text) => fuzzyScore(query, text) !== null));
            expect(found.length, `${locale} ${query}`).toBeGreaterThan(0);
            if (!named) expect(ids(found), `${locale} ${query}`).toEqual(expect.arrayContaining(spaced));
          }
        }
      }
    }
  });

  spec('EDIT-89', 'ranks the items named for the word above those found by their kind or colour', () => {
    const queries: [string, Locale][] = [
      [firstWord('zh', partKey('street-lamp')), 'zh'], [firstWord('zh', partKey('bench')), 'zh'], [sharedWord('en', 'floor-lamp', 'street-lamp', 'table-lamp'), 'en'],
      [firstWord('en', partKey('bench')), 'en'], [firstWord('zh', colorKey('red')), 'zh'], [firstWord('en', colorKey('pink')), 'en'],
    ];
    for (const [word, locale] of queries) {
      const results = search(word, locale);
      expect(results.some((item) => !foldedIncludes(item.name[locale] ?? item.name.en, word)), word).toBe(true);
      expect(namedFirst(results, word, locale), word).toBe(true);
    }
  });

  spec('EDIT-89', 'finds an item by a colour of its model, and a colour with a kind narrows to both', () => {
    expect(ids(search(firstWord('zh', colorKey('red')), 'zh'))).toEqual(expect.arrayContaining(ofColor('red')));
    expect(ids(search(firstWord('en', colorKey('red')), 'en'))).toEqual(expect.arrayContaining(ofColor('red')));
    const blueLamps = ofPart('street-lamp').filter((id) => ofColor('blue').includes(id));
    expect(blueLamps.length).toBeGreaterThan(0);
    const blue = firstWord('zh', colorKey('blue')), lamp = firstWord('zh', partKey('street-lamp'));
    const namedFor = (item: CatalogEntry, color: MainColor) => listed('zh', colorKey(color)).some((word) => foldedIncludes(item.name.zh ?? '', word));
    const lamps = ids(search(lamp, 'zh'));
    const spaced = search(`${blue} ${lamp}`, 'zh');
    expect(ids(spaced)).toEqual(expect.arrayContaining(blueLamps));
    expect(spaced.every((item) => lamps.includes(item.id) && (item.mainColors?.includes('blue') || namedFor(item, 'blue')))).toBe(true);
    // Unspaced, the query is read as the colour and kind words it holds, so it finds what the spaced one finds, first.
    expect(ids(search(blue + lamp, 'zh')).slice(0, spaced.length)).toEqual(ids(spaced));
    const pinkTables = search(`${firstWord('zh', colorKey('pink'))} ${firstWord('zh', partKey('table'))}`, 'zh');
    expect(pinkTables.length).toBeGreaterThan(0);
    expect(pinkTables.every((item) => item.mainColors?.includes('pink') || namedFor(item, 'pink'))).toBe(true);
    expect(ids(search(`${firstWord('en', colorKey('blue'))} ${sharedWord('en', 'floor-lamp', 'street-lamp', 'table-lamp')}`, 'en'))).toEqual(expect.arrayContaining(blueLamps));
  });

  spec('EDIT-89', 'finds a flower by the colour of its blossoms, not its leaves', () => {
    const byId = new Map(shelved().map((item) => [item.id, item]));
    for (const [id, color] of [['flower-sunflower-red', 'red'], ['flower-violet-pink', 'pink'], ['flower-lily', 'white']] as const) {
      const flower = byId.get(id)!, query = firstWord('zh', colorKey(color));
      expect(flower.name.zh!.includes(query), `${id} is found by its colour, not its name`).toBe(false);
      expect(flower.mainColors?.[0], id).toBe(color);
      expect(ids(search(query, 'zh')), query).toContain(id);
    }
    expect(byId.get('tree-peach')!.mainColors).toEqual(['pink']);
    expect(byId.get('plant-agave')!.mainColors).toEqual(['green']);
  });

  spec('EDIT-89', 'finds an item by the game\'s own words for it, in Chinese and English', () => {
    const tagged = new Map<string, string[]>();
    for (const item of shelved()) for (const word of item.gameWords ?? []) tagged.set(word, [...(tagged.get(word) ?? []), item.id]);
    const words = [...tagged.keys()];
    expect(words.some(writtenWithoutSpaces)).toBe(true);
    expect(words.some((word) => !writtenWithoutSpaces(word))).toBe(true);
    let unnamed = 0;
    for (const [word, items] of tagged) {
      const found = search(word, writtenWithoutSpaces(word) ? 'zh' : 'en');
      expect(ids(found), word).toEqual(expect.arrayContaining(items));
      unnamed += found.filter((item) => items.includes(item.id) && !foldedIncludes(item.name.zh ?? '', word) && !foldedIncludes(item.name.en, word)).length;
    }
    expect(unnamed).toBeGreaterThan(0);
  });

  spec('EDIT-89', 'still finds an item by an alias its name lacks', () => {
    const peach = shelved().find((item) => item.id === 'tree-peach')!;
    expect(ids(search('pink', 'en'))).toContain('tree-peach');
    const aliases = (peach.aliases ?? []).filter((alias) => !foldedIncludes(peach.name.zh ?? '', alias) && !foldedIncludes(peach.name.en, alias));
    expect(aliases.length).toBeGreaterThan(0);
    for (const alias of aliases) expect(ids(search(alias, 'zh')), alias).toContain('tree-peach');
  });

  spec('EDIT-89', 'lets a lone category word match names only', () => {
    const bridges = search('bridge', 'en');
    expect(bridges.length).toBeGreaterThan(0);
    expect(bridges.every((item) => foldedIncludes(item.name.en, 'bridge') || item.aliases?.some((a) => foldedIncludes(a, 'bridge')) || item.gameWords?.some((w) => foldedIncludes(w, 'bridge')))).toBe(true);
  });
});
