import { useMemo } from 'react';
import { sessionDesignNotes, useAgentSession } from '../../../agent/boot';
import type { DesignNotes } from '../../../core/model/design-notes';
import { useEditorStore } from '../../../state/store';

/** The design notes the assistant's record makes of the open map while Save and share stands open;
 *  null where it makes none. Read as one string, so a session that moves without changing them
 *  renders nothing again. */
export function useOwnDesignNotes(): DesignNotes | null {
  const open = useEditorStore((s) => s.modals.share);
  const mapId = useEditorStore((s) => s.gridState?.template.id);
  const written = useAgentSession((s) => (open ? JSON.stringify(sessionDesignNotes(s, mapId) ?? null) : 'null'));
  return useMemo(() => JSON.parse(written) as DesignNotes | null, [written]);
}
