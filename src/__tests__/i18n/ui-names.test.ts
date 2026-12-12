/**
 * A `{ui:key}` token in copy shows the named control's own label. A token naming a key no table
 * holds would show the key itself to the reader, so every token in every locale's interface and Help
 * text must name a key of the interface or Help tables, in that locale or in English.
 */
import { describe, expect, it } from 'vitest';
import { HELP_TABLES, translations } from '../_support/locale-tables';
import { LOCALES } from '../../core/model/locale';

const TOKEN = /\{ui:([^}]+)\}/g;

describe('interface names inside copy', () => {
  it.each(LOCALES)('every {ui:key} token of %s names a key its reader can resolve', (locale) => {
    const own = { ...translations[locale], ...HELP_TABLES[locale] };
    const english = { ...translations.en, ...HELP_TABLES.en };
    const unresolved: string[] = [];
    for (const [key, text] of Object.entries(own)) {
      for (const [, name] of text.matchAll(TOKEN)) {
        if (!(name! in own) && !(name! in english)) unresolved.push(`${key}: ${name}`);
      }
    }
    expect(unresolved).toEqual([]);
  });
});
