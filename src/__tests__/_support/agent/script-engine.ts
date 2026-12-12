import { compileScript } from '../../../agent/tools/script/engine';

/** Loads the script engine, which a script's first run otherwise does in real time: a test that waits by counting promise turns calls this first. */
export async function loadScriptEngine(): Promise<void> {
  const script = await compileScript('', []);
  if (!('error' in script)) script.dispose();
}
