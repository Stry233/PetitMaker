/**
 * How a set of blueprints shares out over share images: a chosen number on each, in the order given,
 * the last image holding what is left, each image a self-contained set with its own code. Which
 * numbers may be chosen for a set is the layout's to say (`run/blueprint-image.ts:blueprintImageSplit`),
 * so an image never closes early by itself.
 */
import type { BlueprintRecord } from '../../blueprint/format';
import { encodeBlueprintPayload } from '../../share/codec/blueprint-payload';
import type { ShareCodeMeta } from '../../share/codec/payload';
import { ShareTooLargeError } from '../../share/errors';

import { BLUEPRINTS_PER_IMAGE } from '../types';

export { BLUEPRINTS_PER_IMAGE };

/** One image's share of the set: its blueprints and the payload of the code that carries them, null
 *  where even one blueprint alone is more than a payload holds. */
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

/** `records` in images of `count` each, in their order (at least one, at most six), the last image
 *  holding what is left. */
export async function splitForImages(
  records: readonly BlueprintRecord[], meta: Pick<ShareCodeMeta, 'appVersion' | 'createdAt'>, count = BLUEPRINTS_PER_IMAGE,
): Promise<BlueprintImagePart[]> {
  const each = Math.min(BLUEPRINTS_PER_IMAGE, Math.max(1, Math.floor(count)));
  const parts: BlueprintImagePart[] = [];
  for (let at = 0; at < records.length; at += each) {
    const held = records.slice(at, at + each);
    const code = await encoded(held, meta);
    parts.push({ records: held, payload: code?.payload ?? null, omitted: code?.omitted ?? 0 });
  }
  return parts;
}
