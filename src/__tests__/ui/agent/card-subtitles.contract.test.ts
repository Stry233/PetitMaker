/**
 * A card's title and its subtitle in the assistant's panel close without a full stop in every
 * locale. The titles are the head's status word, a request cell's title and a confirmation's
 * question; the subtitles the fact under the status word, the line under a cell's title, the line
 * under a confirmation's question and the caption under a welcome row's order. The keys those slots
 * read are `ui/agent/derive/subtitles.ts:TITLE_KEYS` and `SUBTITLE_KEYS`; a counted key is held in
 * each of its forms.
 */
import { describe, it, expect } from 'vitest';
import type { Locale } from '../../../core/model/locale';
import { SUBTITLE_KEYS, TITLE_KEYS } from '../../../ui/agent/derive/subtitles';
import { translations } from '../../_support/locale-tables';
import { countedBase } from '../../_support/plural-keys';

/** A full stop as each script writes it; a question mark or an exclamation mark may close a subtitle. */
const FULL_STOP = /[.。．｡]$/u;

const locales = Object.keys(translations) as Locale[];
const slotsOf = (lists: Record<string, readonly string[]>): [string, readonly string[]][] => Object.entries(lists);

/** `base` and the counted forms of it that `locale` declares. */
function forms(locale: Locale, base: string): string[] {
  return Object.keys(translations[locale]).filter((key) => key === base || countedBase(key) === base);
}

describe.each([
  ['titles', slotsOf(TITLE_KEYS)],
  ['subtitles', slotsOf(SUBTITLE_KEYS)],
] as const)('the assistant panel\'s card %s', (_kind, slots) => {
  it.each(slots)('%s: every key is in every locale', (_slot, keys) => {
    const missing = locales.flatMap((locale) => keys.filter((key) => !(key in translations[locale])).map((key) => `${locale} ${key}`));
    expect(missing).toEqual([]);
  });

  it.each(slots)('%s: no string closes on a full stop', (_slot, keys) => {
    const closed = locales.flatMap((locale) => keys.flatMap((base) => forms(locale, base))
      .filter((key) => FULL_STOP.test(translations[locale][key]!.trimEnd()))
      .map((key) => `${locale} ${key}: ${translations[locale][key]}`));
    expect(closed).toEqual([]);
  });
});
