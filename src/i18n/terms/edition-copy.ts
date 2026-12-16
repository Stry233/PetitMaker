/** The copy an edition speaks with where the editions differ, as the keys a surface translates. */
import { IS_LITE, SUPPORTS_PICTURE_IMPORT } from '../../platform/build/edition';
import type { I18nKey } from '../keys';

/** The Lite hint about keeping a map: only a host that reads a picture back may promise that the
 *  picture reopens the map. Records name it in their Lite variant, so both editions carry it. */
const LITE_SAVE_HINT = SUPPORTS_PICTURE_IMPORT ? 'lite.save_hint' : 'lite.save_hint_device';

type EditionCopy = Readonly<Record<string, I18nKey | null>>;

/** The copy that differs between editions, as i18n keys. Null where the edition shows none. */
export const EDITION_COPY = IS_LITE ? {
  badge: 'lite.badge',
  exportResponsibility: 'lite.responsibility',
  importPick: 'lite.import_pick',
  importNote: 'lite.import_hint',
  saveHint: LITE_SAVE_HINT,
  teamOrder: null,
} as const satisfies EditionCopy : {
  badge: null,
  exportResponsibility: 'export.notice.responsibility',
  importPick: null,
  importNote: 'import.note',
  saveHint: LITE_SAVE_HINT,
  teamOrder: 'about.team_order',
} as const satisfies EditionCopy;
