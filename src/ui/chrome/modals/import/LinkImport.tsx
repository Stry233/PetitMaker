/**
 * The confirmation for a map the page was opened with through a link, which
 * `editor/opening/link-import.ts` reads and installs: the app's own sites read their address, and a
 * Lite host's container says what it was opened with (`editor/export/delivery/host-deliveries.ts:HOST_MAP_LINK`).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useEditorStore } from '../../../../state/store';
import { useT } from '../../../../i18n/context';
import { importLeaves } from '../../../../editor/opening/map-library';
import { createLinkImport } from '../../../../editor/opening/link-import';
import { ModalShell } from '../../../primitives/window/ModalShell';
import { windowColumn, windowFrame } from '../../../primitives/window/Window';
import { ImportConfirm } from './ImportConfirm';
import { IMPORT_CARD_WIDTH } from './ImportDropZone';

/** `arriving` yields the map code the page's address carries, or null; it is read once the tab's own
 *  map has arrived, and again when the open page is given a new fragment. */
export function LinkImport({ arriving }: { arriving: () => string | null }) {
  const t = useT();
  const gridState = useEditorStore((s) => s.gridState);
  const [link] = useState(() => createLinkImport(arriving));
  const pending = useSyncExternalStore(link.subscribe, link.snapshot);
  useEffect(() => link.watch(), [link]);
  return (
    <ModalShell helpTarget={{ page: 'share' }} open={pending !== null} onClose={link.dismiss} cardStyle={windowFrame} size="panel" width={IMPORT_CARD_WIDTH} ariaLabel={t('import.confirm_title')}>
      {pending && <div style={windowColumn}>
        <ImportConfirm
          preview={pending.inspection.preview}
          name={pending.name}
          leaves={importLeaves(gridState)}
          busy={false}
          onConfirm={link.confirm}
          onCancel={link.dismiss}
        />
      </div>}
    </ModalShell>
  );
}
