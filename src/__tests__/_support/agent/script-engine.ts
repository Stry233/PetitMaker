import { compileScript } from '../../../agent/tools/script/engine';
import type { SessionLog } from '../../../agent/core/log';
import { pendingGate } from '../../../agent/core/loop/input/gates';

/** Loads the script engine, which a script's first run otherwise does in real time: a test that waits by counting promise turns calls this first. */
export async function loadScriptEngine(): Promise<void> {
  const script = await compileScript('', []);
  if (!('error' in script)) script.dispose();
}

/** Yields whole turns of the event loop until `log` stands at a question other than `answered` or `done` has
 *  settled: a module's first load, the script engine and a script's queued kit work answer on later turns,
 *  however many a busy machine takes. Work that reaches neither is a hang, which the test's own limit catches. */
export async function reachWait(log: SessionLog, done: Promise<unknown>, answered?: string): Promise<void> {
  let ended = false;
  void done.then(() => { ended = true; }, () => { ended = true; });
  for (;;) {
    for (let i = 0; i < 200; i++) await Promise.resolve();
    const gate = pendingGate(log);
    if (ended || (gate !== undefined && gate.gateId !== answered)) return;
    await new Promise<void>((turn) => { setImmediate(turn); });
  }
}
