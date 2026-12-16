/**
 * The web edition's surfaces, which the root hands to the frame (`shell/handed-surfaces.ts`), and
 * what the root itself asks of the assistant. A Lite build replaces this module with
 * `lite/edition-surfaces.tsx` (`scripts/edition-build.mts`).
 */
import { lazy } from 'react';
import { memoLoad } from '../../platform/async/memo-load';
import { isConnected, jobRunningIn, useAgentConnection, useAgentSession } from '../../agent/boot';
import { useEditorStore } from '../../state/store';
import { warmPictures } from '../agent/welcome/task-pictures';
import { CharacterHost } from '../agent/character/CharacterHost';
import { Windows, loadStylizeWindow } from '../shell/windows/Windows';
import { StylizeEntry } from '../chrome/modals/export/stylize/StylizeEntry';
import { loadHelpFactsAbove, loadHelpModal, loadWhatsThisLayer } from '../help/loaders';
import { useContextHelp } from '../help/use-context-help';
import type { EditionSurfaces } from '../shell/handed-surfaces';

/** The runner and provider SDKs stay behind this chunk; the warm schedule and the panel share its loader. */
const loadPanelColumn = memoLoad(() => import('../agent/column/PanelColumn'));

export const surfaces: EditionSurfaces = {
  Windows,
  CharacterHost,
  PanelColumn: lazy(loadPanelColumn),
  StylizeEntry,
  loadPanelColumn,
  loadStylizeWindow,
  // The assistant's first recommended tasks' pictures, of the view the map is in when the schedule is planned.
  editionWarmFiles: () => warmPictures(useEditorStore.getState().viewMode),
  useAssistantConnected: () => useAgentConnection(isConnected),
  useAssistantJobRunning: () => useAgentSession(jobRunningIn),
  loadHelpModal,
  loadWhatsThisLayer,
  loadHelpFactsAbove,
  useContextHelp,
};

export function clearAssistantSession(): void { useAgentSession.getState().clearSession(); }

export { assistantJobRunning, watchPairAddress, watchRestoredSession } from '../../agent/boot';
