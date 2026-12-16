// Allocation bounds shared by every untrusted import path.
import { PLANET_MAX_CELLS } from '../../../core/model/planet/planet';

/** Objects a map cell can hold. `area * MAX_OBJECTS_PER_CELL` bounds an imported object list. */
export const MAX_OBJECTS_PER_CELL = 8;

/** The longest span an object record may carry, in macro cells, in every carrier (map, history,
 *  blueprint, copy): no longer span fits on the largest planet. The game's bridges span far less;
 *  the placement rules, never decoding, hold that, so a file a rule change outdates still opens. */
export const SPAN_MAX_LENGTH = PLANET_MAX_CELLS;

/** Largest file byte length accepted for import. */
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

/** Largest zip of share pictures accepted for import; each picture in it is bounded by `MAX_IMPORT_BYTES`. */
export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
