import { lazy } from 'react';
import { memoLoad } from '../../platform/async/memo-load';
import { isConnected, jobRunningIn, useAgentConnection, useAgentSession } from '../../agent/boot';
import { useEditorStore } from '../../state/store';
import { warmPictures } from '../agent/welcome/task-pictures';
export { CharacterHost } from '../agent/character/CharacterHost';
export { GenerateShelf } from './bars/generate/GenerateShelf';
export { Windows } from './windows/Windows';
/** The runner and provider SDKs stay behind this chunk; the warm schedule and the panel share its loader. */
export const loadPanelColumn = memoLoad(() => import('../agent/PanelColumn'));
export const PanelColumn = lazy(loadPanelColumn);
/** The Art style group the picture controls show, which opens the illustration window; a surface
 *  mounting the controls hands it down, since they rank below the frame. */
export { StylizeEntry } from '../chrome/modals/export/stylize/StylizeEntry';
/** The illustration window, opened from Export. */
export const loadStylizeWindow = memoLoad(() => import('../chrome/modals/export/stylize/StylizeWindow'));
/** The edition's own first-use files for the warm schedule: the assistant's first recommended tasks'
 *  pictures, of the view the map is in when the schedule is planned. */
export function editionWarmFiles(): readonly string[] { return warmPictures(useEditorStore.getState().viewMode); }
export function useAssistantConnected(): boolean { return useAgentConnection(isConnected); }
export function clearAssistantSession(): void { useAgentSession.getState().clearSession(); }

export { assistantJobRunning, watchRestoredSession } from '../../agent/boot';

/** `assistantJobRunning`, re-read whenever the assistant session changes. */
export function useAssistantJobRunning(): boolean {
  return useAgentSession(jobRunningIn);
}

/** The Help Center ranks above the frame; both editions hand it to the frame here. */
export { loadHelpFactsAbove, loadHelpModal, loadWhatsThisLayer } from '../help/loaders';
export { useContextHelp } from '../help/use-context-help';
