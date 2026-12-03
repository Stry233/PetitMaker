/** Counted copy picks its plural form on an engine without `Intl.PluralRules` (Lite's Chrome 61) as it
 *  does where the engine has one, in every locale, for the counts the app shows. */
import { afterEach, expect, it, vi } from 'vitest';
import { LOCALES, type Locale } from '../../core/model/locale';
import { localeTag, pluralCategory } from '../../i18n/locale-info';
import { translateFor } from '../../i18n/context';
import { translations } from '../_support/locale-tables';
import type { TextKey } from '../../i18n/keys';

/** Whole counts, the round millions French counts apart, and halves and quarters. */
const COUNTS = [
  ...Array.from({ length: 2001 }, (_, n) => n),
  ...[1, 2, 3, 10, 21].map((m) => m * 1_000_000), 1_000_001, 1_500_000, 10_000, 100_000,
  0.25, 0.5, 1.5, 2.5, 4.5, 11.5, 21.5, 101.5,
];

/** An engine as Lite's oldest host runs it: the rest of `Intl`, without `PluralRules`. */
const withoutPluralRules = (): void => { vi.stubGlobal('Intl', Object.assign(Object.create(Intl) as typeof Intl, { PluralRules: undefined })); };

/** Every base key a locale writes plural forms for. */
const countedKeys = (): TextKey[] => Object.keys(translations.en).flatMap((key) => {
  const m = /^(.*)_(one|few|many)$/.exec(key);
  return m && m[1]! in translations.en ? [m[1]! as TextKey] : [];
});

afterEach(() => { vi.unstubAllGlobals(); });

it('a counted string reads the form its count selects on an engine without Intl.PluralRules', () => {
  const keys = [...new Set(countedKeys())];
  expect(keys.length).toBeGreaterThan(0);
  const read = (): string[] => LOCALES.flatMap((locale: Locale) => keys.flatMap((key) =>
    [0, 1, 2, 5, 11, 21, 22, 1_000_000, 1.5].map((n) => translateFor(locale, key, { n } as never))));
  withoutPluralRules();
  const fallback = read();
  vi.unstubAllGlobals();
  expect(fallback).toEqual(read());
});

it.each(LOCALES)('without Intl.PluralRules, %s selects the category Intl.PluralRules selects', (locale) => {
  const rules = new Intl.PluralRules(localeTag(locale));
  const expected = COUNTS.map((n) => `${n}:${rules.select(n)}`);
  withoutPluralRules();
  expect(COUNTS.map((n) => `${n}:${pluralCategory(locale, n)}`)).toEqual(expected);
});
