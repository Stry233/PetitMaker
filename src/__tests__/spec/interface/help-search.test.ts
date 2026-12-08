/** Help search over the pages' titles, headings and text. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { searchHelp } from '../../../editor/help/search';

const found = (query: string): string[] => searchHelp('fr', query).map((hit) => `${hit.page}#${hit.anchor ?? ''}`);

describe('Help search', () => {
  spec('UI-89', 'finds the same sections whatever the accents and character width typed', () => {
    const accented = found('sélection');
    expect(accented.length).toBeGreaterThan(0);
    expect(found('selection')).toEqual(accented);
    expect(found('ＳＥＬＥＣＴＩＯＮ')).toEqual(accented);
  });
});
