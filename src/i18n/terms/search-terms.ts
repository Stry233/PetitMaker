/* The search vocabulary catalog search matches: every locale's words for each catalog category, and
 * the interface language's and English words for each furnishing part and main colour. */
import { CATEGORY_BY_ID } from '../../config/catalog/categories';
import type { MainColor } from '../../config/catalog/catalog-entry';
import type { CategoryId } from '../../core/model/types';
import type { FurnishingPart } from '../../core/model/catalog/furnishing';
import { LOCALES, type Locale } from '../../core/model/locale';
import type { CategoryTerms, SearchTerms } from '../../state/catalog/catalog-search';
import type { I18nKey } from '../keys';
import { translateFor } from '../context';
import { loadAllLocales, localeTablesVersion } from '../translations';

/** Each furnishing part's list of words a player types for it. */
const PART_KEYS: Readonly<Record<FurnishingPart, I18nKey>> = {
  seat: 'catalog.terms_part_seat', bench: 'catalog.terms_part_bench', bed: 'catalog.terms_part_bed', lounger: 'catalog.terms_part_lounger',
  swing: 'catalog.terms_part_swing', table: 'catalog.terms_part_table', 'low-table': 'catalog.terms_part_low_table', desk: 'catalog.terms_part_desk',
  shelf: 'catalog.terms_part_shelf', counter: 'catalog.terms_part_counter', 'floor-lamp': 'catalog.terms_part_floor_lamp',
  'street-lamp': 'catalog.terms_part_street_lamp', tabletop: 'catalog.terms_part_tabletop', 'table-lamp': 'catalog.terms_part_table_lamp',
  rug: 'catalog.terms_part_rug', planter: 'catalog.terms_part_planter', topiary: 'catalog.terms_part_topiary', fence: 'catalog.terms_part_fence',
  screen: 'catalog.terms_part_screen', fountain: 'catalog.terms_part_fountain', pavilion: 'catalog.terms_part_pavilion',
  hearth: 'catalog.terms_part_hearth', tent: 'catalog.terms_part_tent', statue: 'catalog.terms_part_statue', rockery: 'catalog.terms_part_rockery',
  parasol: 'catalog.terms_part_parasol', arch: 'catalog.terms_part_arch', sign: 'catalog.terms_part_sign',
  'street-fixture': 'catalog.terms_part_street_fixture', bin: 'catalog.terms_part_bin', appliance: 'catalog.terms_part_appliance',
  farm: 'catalog.terms_part_farm', stall: 'catalog.terms_part_stall', 'side-cabinet': 'catalog.terms_part_side_cabinet',
  crate: 'catalog.terms_part_crate', workbench: 'catalog.terms_part_workbench', 'camp-piece': 'catalog.terms_part_camp_piece',
  ornament: 'catalog.terms_part_ornament', play: 'catalog.terms_part_play', plush: 'catalog.terms_part_plush', 'on-water': 'catalog.terms_part_on_water',
};

/** Each main colour's list of words. */
const COLOR_KEYS: Readonly<Record<MainColor, I18nKey>> = {
  red: 'catalog.terms_color_red', orange: 'catalog.terms_color_orange', yellow: 'catalog.terms_color_yellow', green: 'catalog.terms_color_green',
  blue: 'catalog.terms_color_blue', purple: 'catalog.terms_color_purple', pink: 'catalog.terms_color_pink', brown: 'catalog.terms_color_brown',
  white: 'catalog.terms_color_white', black: 'catalog.terms_color_black', grey: 'catalog.terms_color_grey',
};

const parse = (list: string): string[] => list.split(/[,，、]/).map((term) => term.trim()).filter(Boolean);

/** A category's words in one locale: its search words, then its shelf tab and placing names. */
function wordsIn(locale: Locale, category: CategoryId): string[] {
  const entry = CATEGORY_BY_ID.get(category);
  if (!entry) return [category];
  const labels = entry.placement ? [entry.placement.tabKey, entry.placement.placeKey] : [];
  return [...parse(translateFor(locale, entry.searchKey)), ...labels.map((key) => translateFor(locale, key))];
}

/** One search locale's word lists, for the locale tables loaded when they were built. */
interface Vocabulary {
  category: Map<CategoryId, readonly string[]>;
  listed: Map<I18nKey, readonly string[]>;
}
const cache = new Map<Locale, Vocabulary>();
let cachedTables = -1;

/** The words a catalog search in `locale` may use. A category answers to every locale's words, the
 *  active locale's first, then English, then the rest, so a category word in any language narrows a
 *  search whatever the interface language; the first lookup fetches the locale tables not yet loaded,
 *  and until they arrive a search reads the loaded ones. A part and a colour answer to the active
 *  locale's words and English, as an item's name does. */
export function catalogSearchTerms(locale: Locale): SearchTerms {
  if (cachedTables !== localeTablesVersion()) { cache.clear(); cachedTables = localeTablesVersion(); }
  let vocabulary = cache.get(locale);
  if (!vocabulary) cache.set(locale, (vocabulary = { category: new Map(), listed: new Map() }));
  const { category: byCategory, listed } = vocabulary;
  const order = [...new Set<Locale>([locale, 'en', ...LOCALES])];
  const category: CategoryTerms = (id) => {
    let list = byCategory.get(id);
    if (!list) {
      loadAllLocales().catch(() => {});
      list = [...new Set(order.flatMap((l) => wordsIn(l, id)))];
      byCategory.set(id, list);
    }
    return list;
  };
  const words = (key: I18nKey): readonly string[] => {
    let list = listed.get(key);
    if (!list) {
      list = [...new Set([locale, 'en' as const].flatMap((l) => parse(translateFor(l, key))))];
      listed.set(key, list);
    }
    return list;
  };
  return { category, part: (part) => words(PART_KEYS[part]), color: (color) => words(COLOR_KEYS[color]) };
}
