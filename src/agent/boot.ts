/*
 * The harness as the frame's first load reads it: the session store the shell and the hosted
 * character watch, the connection store over the credential store and its sealed keys with the
 * readiness reads every surface shares, the model rosters and what each session phase means for the
 * loop. These load with the frame anyway, so they add nothing to the first load; the reading of a
 * pairing link in the page's address adds its own few lines and the wire's constants, and loads the
 * link itself only for a whole code. The panel's own reading is `panel.ts`, loaded with its chunk,
 * and its lazy boundary runs the harness through `panel-runtime.ts`.
 */
import { onSessionRestored } from '../editor/opening/restore';
import { useAgentConnection } from './connection/connection-store';
import { jobRunningIn, useAgentSession } from './session/session-store';

export { helperViews, jobRunningIn, panelView, useAgentSession } from './session/session-store';
export { PHASE_TRAITS } from './core/phase/session-phase';
export { watchPairAddress } from './exec/pair-address';
export {
  connectionGaps, connectionReady, connectionStamp, effortKey, isConnected, runnerSettings,
  useAgentConnection, type ArmedConnection,
} from './connection/connection-store';

/** Reads the saved provider, model, supervision and key status, as the page opens. */
export function hydrateAssistantConnection(): Promise<void> {
  return useAgentConnection.getState().hydrate();
}

/** Keeps the assistant's session with the map through a restore: each restore the editor reports
 *  reads the saved session of the map it installed, whoever asked for the restore. Returns the stop. */
export function watchRestoredSession(): () => void {
  return onSessionRestored(() => useAgentSession.getState().hydrate());
}

/** Whether an assistant job is live now. */
export function assistantJobRunning(): boolean {
  return jobRunningIn(useAgentSession.getState());
}
