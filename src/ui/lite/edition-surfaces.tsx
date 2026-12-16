import type * as Web from '../app/edition-surfaces';
import type { EditionSurfaces } from '../shell/handed-surfaces';
import { LiteWindows } from './LiteWindows';
import { loadHelpFactsAbove, loadHelpModal, loadWhatsThisLayer } from '../help/loaders';
import { useContextHelp } from '../help/use-context-help';

/** The edition has no assistant and no illustration window: their surfaces draw nothing and their
 *  loaders resolve to nothing. */
export const surfaces: EditionSurfaces = {
  Windows: LiteWindows,
  CharacterHost: () => null,
  PanelColumn: () => null,
  StylizeEntry: () => null,
  loadPanelColumn: () => Promise.resolve(),
  loadStylizeWindow: () => Promise.resolve(),
  editionWarmFiles: () => [],
  useAssistantConnected: () => false,
  useAssistantJobRunning: () => false,
  loadHelpModal,
  loadWhatsThisLayer,
  loadHelpFactsAbove,
  useContextHelp,
};

export const clearAssistantSession: typeof Web.clearAssistantSession = () => {};
export const assistantJobRunning: typeof Web.assistantJobRunning = () => false;
export const watchRestoredSession: typeof Web.watchRestoredSession = () => () => {};
export const watchPairAddress: typeof Web.watchPairAddress = () => () => {};
