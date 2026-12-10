import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../core/model/locale';
import { APP_FONT_FAMILY, CJK_FACE, LATIN_FACE, fontFamilyFor } from '../../assets/fonts/family';

const first = (stack: string): string => stack.split(',')[0]!.trim().replace(/'/g, '');

describe('the interface font stack by locale', () => {
  it('sets Vietnamese in the Latin face first, which carries every Vietnamese letter, with the CJK face behind it', () => {
    const stack = fontFamilyFor('vi');
    expect(first(stack)).toBe(LATIN_FACE);
    expect(stack).toContain(CJK_FACE);
  });

  it('keeps the shared stack for every other locale', () => {
    for (const locale of LOCALES.filter((l) => l !== 'vi')) expect(fontFamilyFor(locale), locale).toBe(APP_FONT_FAMILY);
  });
});
