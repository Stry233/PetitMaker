// The sharer's own design notes on their way out: what the text check reads of them before a file, a
// share code or a link carries them, and their size where a window shows it.
import { designNotesBytes, designNotesTexts, type DesignNotes } from '../../core/model/design-notes';
import { needsTextReview, type TextPart } from '../../pipelines/moderation/facts';

export { designNotesBytes };

/** The texts the check must approve before `notes` travel: each order and each closing summary as a
 *  passage of its own (`apart`), as the check reads them when a map brings them, since the closing
 *  words are a model's and were never checked; none without notes. */
export function designNotesParts(notes: DesignNotes | null | undefined): TextPart[] {
  return designNotesTexts(notes ?? undefined).filter(needsTextReview).map((text) => ({ field: 'design-notes' as const, text, apart: true as const }));
}

/** What a link to the map carries beside the map and its title and description. */
export interface MapLinkExtras {
  /** The sharer's own design notes, which passed the text check; left out of a link they do not fit. */
  designNotes?: DesignNotes;
}
