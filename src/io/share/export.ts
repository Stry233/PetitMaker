// Build the visible share-code band for a state (the only carrier).
import type { ExportableState } from '../save/exportable-state';
import type { MapProvenanceSummary } from '../../core/provenance/types';
import { encodeMapPayload, type ShareCodeMeta } from './codec/payload';
import { encodePlannedGlyph } from './glyph/encode';
import { moduleBaseFor } from './glyph/geometry';
import { bandAlone, planShare, type ShareClass, type SharePage } from './glyph/planner';
import type { GlyphPlan, GlyphProfile } from './glyph/profiles';
import { ShareTooLargeError } from './errors';
import { fitNotesLast, withoutNotes } from './notes-last';

export interface ShareCode {
  rgba: Uint8Array;
  width: number;
  height: number;
  profile: GlyphProfile;
  plan: GlyphPlan;
  payloadLen: number;
  /** What the picture was measured to survive on the page it was planned for (`glyph/planner.ts`). */
  survives: ShareClass;
  /** The title and description did not fit beside the map in any code the page carries and were left out. */
  notesOmitted: boolean;
  /** The design notes `state` held did not travel: no code the page carries holds them beside the map. */
  designNotesOmitted: boolean;
}

/** Render the share-code band at the module base for a composition width, planned for `page`, the
 *  picture it stands in; a caller that lays no page out gets the band planned as standing alone. A
 *  map no code on that page holds throws `ShareTooLargeError`, which names the annotations where the
 *  map fits a code without them. */
export async function buildShareCode(
  state: ExportableState,
  summary: MapProvenanceSummary | null,
  meta: ShareCodeMeta,
  compositionWidth: number,
  page?: SharePage,
): Promise<ShareCode | null> {
  const mb = moduleBaseFor(compositionWidth);
  if (mb === null) return null; // composition too small for a robust code
  const on = page ?? bandAlone(mb, compositionWidth);
  /** The payload of `of` with its glyph, null where no code the page carries holds it. */
  const fit = async (of: ExportableState): Promise<{ payload: Uint8Array; g: ReturnType<typeof encodePlannedGlyph>; survives: ShareClass } | null> => {
    const payload = await encodeMapPayload(of, summary, meta);
    const planned = planShare(payload.length, mb, on);
    return planned && { payload, g: encodePlannedGlyph(payload, mb, planned.plan), survives: planned.survives };
  };
  try {
    const { fitted: built, notesOmitted, designNotesOmitted } = await fitNotesLast(state, fit);
    if (!built) throw new ShareTooLargeError('Map payload exceeds the densest PetitGlyph profile.');
    return { ...built.g, payloadLen: built.payload.length, survives: built.survives, notesOmitted, designNotesOmitted };
  } catch (e) {
    if (!(e instanceof ShareTooLargeError) || !state.annotations) throw e;
    const plain = state.designNotes ? { ...state, designNotes: undefined } : state;
    if (await fit({ ...(withoutNotes(plain) ?? plain), annotations: undefined })) throw new ShareTooLargeError('Annotations exceed the densest PetitGlyph profile.', true);
    throw e;
  }
}
