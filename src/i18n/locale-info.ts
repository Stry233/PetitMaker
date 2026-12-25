/** Each UI locale's tag, names, list style and plural rules. */
import type { Locale } from '../core/model/locale';

/** How a locale joins a run of names: `sep` between the leading items, `and` before the last. */
interface ListStyle {
  readonly sep: string;
  readonly and: string;
}

interface LocaleInfo {
  /** BCP 47 tag, for `lang` attributes and `Intl` formatters. */
  readonly tag: string;
  /** The language's name in its own script, as the language picker shows it. */
  readonly label: string;
  /** The language's English name, as model-facing prompts name it. */
  readonly englishName: string;
  readonly list: ListStyle;
  /** The CLDR plural category of a count of zero or more, for engines without `Intl.PluralRules`
   *  (Lite's Chrome 61); `src/__tests__/i18n/interpolation.test.ts` holds it to `Intl.PluralRules`. */
  readonly plural: (n: number) => Intl.LDMLPluralRule;
}

/** Chinese, Japanese, Korean, Thai, Indonesian and Vietnamese copy has one form for every count. */
const noPlural = (): Intl.LDMLPluralRule => 'other';

/** Russian: whole counts by their last digits, fractions `other`. */
function russianPlural(n: number): Intl.LDMLPluralRule {
  if (!Number.isInteger(n)) return 'other';
  const last = n % 10, lastTwo = n % 100;
  if (last === 1 && lastTwo !== 11) return 'one';
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'few';
  return 'many';
}

export const LOCALE_INFO: Readonly<Record<Locale, LocaleInfo>> = {
  zh: { tag: 'zh-CN', label: '中文', englishName: 'Simplified Chinese', list: { sep: '、', and: '、' }, plural: noPlural },
  en: { tag: 'en', label: 'English', englishName: 'English', list: { sep: ', ', and: ' and ' }, plural: (n) => (n === 1 ? 'one' : 'other') },
  ja: { tag: 'ja', label: '日本語', englishName: 'Japanese', list: { sep: '、', and: '、' }, plural: noPlural },
  ko: { tag: 'ko', label: '한국어', englishName: 'Korean', list: { sep: ', ', and: ' 및 ' }, plural: noPlural },
  ru: { tag: 'ru', label: 'Русский', englishName: 'Russian', list: { sep: ', ', and: ' и ' }, plural: russianPlural },
  th: { tag: 'th', label: 'ไทย', englishName: 'Thai', list: { sep: ', ', and: ' และ ' }, plural: noPlural },
  id: { tag: 'id', label: 'Indonesia', englishName: 'Indonesian', list: { sep: ', ', and: ' dan ' }, plural: noPlural },
  fr: { tag: 'fr', label: 'Français', englishName: 'French', list: { sep: ', ', and: ' et ' },
    plural: (n) => (n < 2 ? 'one' : Number.isInteger(n) && n % 1_000_000 === 0 ? 'many' : 'other') },
  vi: { tag: 'vi', label: 'Tiếng Việt', englishName: 'Vietnamese', list: { sep: ', ', and: ' và ' }, plural: noPlural },
};

/** The BCP 47 tag for a UI locale. */
export const localeTag = (locale: Locale): string => LOCALE_INFO[locale].tag;

const pluralRules = new Map<Locale, Intl.PluralRules>();

/** The CLDR plural category of `count` in `locale` (`one`, `few`, `many`, `other` and so on), from
 *  `Intl.PluralRules` where the engine has it, else from the locale's own `plural`. */
export function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
  if (typeof Intl.PluralRules !== 'function') return LOCALE_INFO[locale].plural(Math.abs(count));
  let rules = pluralRules.get(locale);
  if (!rules) pluralRules.set(locale, (rules = new Intl.PluralRules(localeTag(locale))));
  return rules.select(count);
}

/** `values` joined as the locale writes a list of names: "a, b and c" in English, ideographic commas throughout in Chinese and Japanese.
 *  `conjunction: false` writes a run of facts that is not an enumeration ("a, b, c") with the same separator. */
export function joinList(locale: Locale, values: readonly string[], { conjunction = true }: { conjunction?: boolean } = {}): string {
  if (values.length < 2) return values[0] ?? '';
  const { sep, and } = LOCALE_INFO[locale].list;
  return `${values.slice(0, -1).join(sep)}${conjunction ? and : sep}${values[values.length - 1]}`;
}

/** Whether `at` falls on the same calendar day as `now` in the reader's own timezone, both in ms. */
export function sameDay(at: number, now: number = Date.now()): boolean {
  const a = new Date(at);
  const b = new Date(now);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** When something was last saved, as the product writes a moment: the time today, the day before that. */
export function savedMoment(locale: Locale, at: number): string {
  return sameDay(at) ? shortTime(locale, at) : shortDate(locale, at);
}

/** A time of day as the locale writes it short, hours and minutes, for a timestamp in ms. */
export function shortTime(locale: Locale, at: number): string {
  return new Date(at).toLocaleTimeString(localeTag(locale), { hour: 'numeric', minute: '2-digit' });
}

/** A day as the locale writes it short, with the month and no year ("Nov 3", "11月3日"), for a
 *  timestamp in ms. */
export function shortDate(locale: Locale, at: number): string {
  return new Date(at).toLocaleDateString(localeTag(locale), { month: 'short', day: 'numeric' });
}
