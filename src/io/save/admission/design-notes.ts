/** The design notes a file or a code brought, as a map may keep them: bounded as any untrusted notes
 *  are, and none in an edition without the assistant, where nothing shows or reads them. */
import { clampDesignNotes, type DesignNotes } from '../../../core/model/design-notes';
import { SUPPORTS_ASSISTANT } from '../../../platform/build/edition';

export function admitDesignNotes(raw: unknown): DesignNotes | undefined {
  return SUPPORTS_ASSISTANT ? clampDesignNotes(raw) : undefined;
}
