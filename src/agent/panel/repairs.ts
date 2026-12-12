/*
 * The repairs that ask something of the harness. The others are the panel's own: they open setup or
 * management or focus the composer.
 */
import { useAgentConnection } from '../connection/connection-store';
import type { RepairAct } from '../core/view/repair-policy';
import { exportSessionLog } from './verbs';
import type { PanelRunner } from '../exec/runner-host';

/** Runs `act` where the harness has a part in it: the held job is continued or ended, a key to fix
 *  is dropped so a new one is asked for, and the raw log is written out. */
export function runRepair(runner: Pick<PanelRunner, 'resume' | 'end'> | null, act: RepairAct): void {
  if (act === 'continue') runner?.resume();
  else if (act === 'stop') runner?.end();
  else if (act === 'fix-key') useAgentConnection.getState().forgetKey();
  else if (act === 'export-log') exportSessionLog();
}
