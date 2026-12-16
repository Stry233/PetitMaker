/**
 * How a set of blueprints shares out over share images: up to six on each, or fewer where the user
 * chooses, in the order given, each
 * image a self-contained set with its own code. An image closes early where one more blueprint would
 * need a band denser than a map's share image uses.
 */
import type { BlueprintRecord } from '../../blueprint/format';
import { encodeBlueprintPayload } from '../../share/codec/blueprint-payload';
import type { ShareCodeMeta } from '../../share/codec/payload';
import { ShareTooLargeError } from '../../share/errors';
import { choosePlan } from '../../share/glyph/profiles';

import { BLUEPRINTS_PER_IMAGE } from '../types';

export { BLUEPRINTS_PER_IMAGE };

/** The densest band several blueprints share: a published map's own (4-tone/3), which survives a
 *  chat's resizing and recompression. Only a blueprint alone may go denser. */
export const SHARED_DIV_MAX = 3;

/** One image's share of the set: its blueprints and the code that carries them, null where even
 *  one blueprint alone is too large for any band. */
export interface BlueprintImagePart {
  readonly records: readonly BlueprintRecord[];
  readonly payload: Uint8Array | null;
  /** Objects the code leaves out, whose item has no place in this build's share order. */
  readonly omitted: number;
}

type Encoded = { payload: Uint8Array; omitted: number } | null;

async function encoded(records: readonly BlueprintRecord[], meta: Pick<ShareCodeMeta, 'appVersion' | 'createdAt'>): Promise<Encoded> {
  try {
    return await encodeBlueprintPayload(records, meta);
  } catch (e) {
    if (e instanceof ShareTooLargeError) return null;
    throw e;
  }
}

/** Whether a code of `payload` bytes fits a band of the density `limit` allows. */
const fitsAt = (e: Encoded, limit: number): boolean => {
  const plan = e ? choosePlan(e.payload.length) : null;
  return plan !== null && plan.profile.div <= limit;
};

/** `records` shared out over images in their order: `cap` to an image (six by default, at most six),
 *  fewer where one more would not fit the shared density, and a blueprint too large to share that
 *  density alone on its own. */
export async function splitForImages(
  records: readonly BlueprintRecord[], meta: Pick<ShareCodeMeta, 'appVersion' | 'createdAt'>, cap = BLUEPRINTS_PER_IMAGE,
): Promise<BlueprintImagePart[]> {
  const most = Math.min(BLUEPRINTS_PER_IMAGE, Math.max(1, Math.floor(cap)));
  const parts: BlueprintImagePart[] = [];
  let at = 0;
  while (at < records.length) {
    let taken = 1;
    let best = await encoded(records.slice(at, at + 1), meta);
    if (fitsAt(best, SHARED_DIV_MAX)) {
      while (taken < most && at + taken < records.length) {
        const next = await encoded(records.slice(at, at + taken + 1), meta);
        if (!fitsAt(next, SHARED_DIV_MAX)) break;
        best = next;
        taken++;
      }
    }
    const carried = best && choosePlan(best.payload.length) ? best : null;
    parts.push({ records: records.slice(at, at + taken), payload: carried?.payload ?? null, omitted: carried?.omitted ?? 0 });
    at += taken;
  }
  return parts;
}
