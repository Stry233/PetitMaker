// The one place that wires `importFile` to the live store, so the modal's file
// picker/drop-zone and the window-level drag-drop overlay read/write the same accessors.
import { useEditorStore } from '../../state/store';
import { host } from '../host/host';
import { loadMap } from '../operations';
import { editorPort } from '../live/context';
import type { ImportFileDeps } from '../../io/import/file';
import { mapConversation } from '../live/map-conversation';
import { SECTION_LABELS } from '../../io/save/facts';
import { translate } from '../../i18n/context';
import { showToast } from '../../platform/channels/toast-bus';
import { onceRepaired } from './landmark-repair';

export function getImportFileDeps(): ImportFileDeps {
  const conversation = mapConversation();
  return {
    ...(conversation ? { bringConversation: (carried: unknown) => {
      // A map that opens into a hand repair is not the tab's until the repair is finished: its
      // conversation waits for that, and a cancelled repair brings none in.
      const held = onceRepaired(() => {
        if (!conversation.bring(carried)) showToast(translate('import.warn_section', { section: translate(SECTION_LABELS.conversation) }), 'info');
      });
      return held || conversation.bring(carried);
    } } : {}),
    // Routed through editor/operations so an import forgets the previous map's generation scope
    // (see editor/operations/map.ts) — loadMap builds its own default RuleRegistry.
    loadMap: (state) => loadMap(editorPort, state),
    // Read fresh each call: applyOptionalSections needs the executor/state loadMap just
    // installed, not whatever was live before this import started.
    getSectionDeps: () => {
      const { commandExecutor, gridState, setLayerLocked } = useEditorStore.getState();
      return {
        executor: commandExecutor ?? null,
        state: gridState!,
        setLayerLocked,
        setCamera: (c) => host.camera.queue(c),
      };
    },
  };
}
