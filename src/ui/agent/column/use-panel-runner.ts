/*
 * The column's one runner, kept by `agent/exec/runner-host.ts`; this hook hands it the render's
 * connection, editor and locale and re-renders when a capability answer arrives.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ArmedConnection } from '../../../agent/boot';
import { createRunnerHost, type PanelRunner } from '../../../agent/panel-runtime';
import { useEditorStore } from '../../../state/store';
import { useLocale } from '../../../i18n/context';

/** Whether two armed connections carry the same fields, since the column builds a new one each render. */
function sameArmed(a: ArmedConnection, b: ArmedConnection): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof ArmedConnection)[]);
  for (const key of keys) if (!Object.is(a[key], b[key])) return false;
  return true;
}

export function usePanelRunner(armed: ArmedConnection, model: string, connected: boolean): PanelRunner | null {
  const [host] = useState(createRunnerHost);
  const executor = useEditorStore((s) => s.commandExecutor);
  // The editor locale seeds assistant language when the order has no clear language.
  const uiLocale = useLocale();
  // A capability answer changes which tool deps the host hands the runner, so it syncs again.
  const capabilities = useSyncExternalStore(host.subscribe, host.version);
  // The connection held while its fields stand, so the sync below runs only when an input moves.
  const [held, setHeld] = useState(armed);
  const current = sameArmed(held, armed) ? held : armed;
  if (current !== held) setHeld(current);
  const runner = host.runner({ armed: current, model, connected, executor, uiLocale });
  useEffect(() => {
    host.sync({ armed: current, model, connected, executor, uiLocale });
  }, [host, current, model, connected, executor, uiLocale, capabilities]);
  // Key revocation stops live work before clearing the credential.
  useEffect(() => (runner ? host.attach() : undefined), [host, runner]);
  return runner;
}
