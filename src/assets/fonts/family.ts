import type { Locale } from '../../core/model/locale';

/** The shipped CJK design face and the Latin accent face, as `fonts.css` declares them. */
export const CJK_FACE = 'Alibaba PuHuiTi 3';
export const LATIN_FACE = 'PW Rounded Sans';

/** The family interface text is set in: first in the stack and covering every script the interface
 *  shows, so the editor's text requests its weights and never the accent face's. */
export const INTERFACE_FACE = CJK_FACE;

/** The stack's tail: faces the device already has, which show before any shipped file loads. */
export const DEVICE_FONT_FAMILY = `'Varela Round', system-ui, sans-serif`;

/** Shared font stack for interface text and labels painted into either map view. */
export const APP_FONT_FAMILY = `'${INTERFACE_FACE}', '${LATIN_FACE}', ${DEVICE_FONT_FAMILY}`;

/** Locales whose letters the CJK face does not all carry. Vietnamese puts tone marks on vowels the
 *  CJK face lacks (ạ, ấ, ệ), so under the shared stack a word would switch face letter by letter;
 *  the Latin face carries every Vietnamese letter, and Han characters still fall to the CJK face. */
const LATIN_FIRST: readonly Locale[] = ['vi'];

/** The interface stack for `locale`. */
export function fontFamilyFor(locale: Locale): string {
  return LATIN_FIRST.includes(locale) ? `'${LATIN_FACE}', '${CJK_FACE}', ${DEVICE_FONT_FAMILY}` : APP_FONT_FAMILY;
}

/** The custom property on the root element that carries the active locale's stack. */
export const FONT_STACK_PROPERTY = '--app-font';

/** The stack DOM text is set in: the active locale's, read through `FONT_STACK_PROPERTY`, so a language
 *  switch restyles every element at once; the shared stack until the property is set. */
export const INTERFACE_FONT_FAMILY = `var(${FONT_STACK_PROPERTY}, ${APP_FONT_FAMILY})`;
