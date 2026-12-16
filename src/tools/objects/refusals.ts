/** The object tools' own refusals: ids no rule carries, each with the message it reads as. */
import type { I18nKey } from '../../i18n/keys';

/** The refusals tools make on their own, under ids no rule carries, with their messages: each reads
 *  as a rule's error, so the toast and the error flash take it unchanged. A rotation is a
 *  PlaceObject like any other, and a copy's ground is judged by the copy, so neither is a rule. */
export const TOOL_REFUSALS = {
  'V-ROTATE-SPAN': 'error.span_no_group_rotate',
  'V-PASTE-GROUND': 'error.paste_ground',
} as const satisfies Record<string, I18nKey>;

export type ToolRefusalId = keyof typeof TOOL_REFUSALS;
