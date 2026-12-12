/**
 * Where a script runs: QuickJS compiled to WebAssembly, on the caller's thread. The page compiles no
 * text as code, so its content policy holds for scripts as for everything else, and a script reaches
 * the page only through the kit values the membrane carries.
 */
import type { QuickJSWASMModule } from 'quickjs-emscripten-core';
import { guestStack, Membrane } from './membrane';

/** The time a script and the kit work it asks for may hold the thread in all, however many pauses divide it: the thread is the page's, and it gets none of it meanwhile. A picture and the user's answer are outside it. `kitMs` tells what the kit's queued work has taken so far. */
const RUN_MS = 10_000;
/** The engine counts allocations, not their sizes, against this, so it stops many small values and not a few huge ones. */
const MEMORY_BYTES = 64 * 1024 * 1024;
const STACK_BYTES = 512 * 1024;

export interface CompiledScript {
  /** Runs the script once with the kit's values, in the order of the names it was compiled with. */
  run(values: readonly unknown[]): Promise<void>;
  /** Whether the running time is used up, the kit's own counted with the script's. */
  spent(): boolean;
  /** Puts what the script wrote into kit data back as it was. Works after `dispose`. */
  restore(): void;
  /** A thrown message as the result may show it, with none of the kit's own code in it. Works after `dispose`. */
  plain(message: string): string;
  /** Frees the script. The kit calls nothing of it afterwards, so this follows the kit's last pending work. */
  dispose(): void;
}

/** The engine a new script is compiled in, one for the page until a script ends abnormally in it. */
let instance: Promise<QuickJSWASMModule> | undefined;

function load(): Promise<QuickJSWASMModule> {
  const loading = (async () => {
    const [{ newQuickJSWASMModuleFromVariant }, { default: variant }] = await Promise.all([
      import('quickjs-emscripten-core'),
      import('@jitl/quickjs-wasmfile-release-sync'),
    ]);
    return newQuickJSWASMModuleFromVariant(variant);
  })();
  loading.catch(() => { if (instance === loading) instance = undefined; });
  return loading;
}

/** An engine stopped mid-run, or one whose script could not be freed, is not used again; the next script gets a new one and this one's memory goes with its last script. */
function retire(used: Promise<QuickJSWASMModule>): void {
  if (instance === used) instance = undefined;
}

/** Lines the wrapper puts before the script's first, so an error's line is the script's own. */
const WRAP_LINES = 1;
const wrap = (code: string, names: readonly string[]): string => `(async function (${names.join(', ')}) { 'use strict'; return (async () => {\n${code}\n})(); })`;

/** The script as the body of an async function whose only names are `names`, or why it does not parse. `store` is the kit data that outlasts it. */
export async function compileScript(
  code: string, names: readonly string[], kitMs: () => number = () => 0, store?: object,
): Promise<CompiledScript | { error: string }> {
  const used = instance ??= load();
  const runtime = (await used).newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(STACK_BYTES);
  let spent = 0;
  let since = 0;
  let stopped = false;
  runtime.setInterruptHandler(() => (stopped ||= spent + kitMs() + (Date.now() - since) > RUN_MS));
  const vm = runtime.newContext();
  // The engine asks the interrupt handler only now and then, so a script of many short turns is stopped at the door instead.
  const membrane = new Membrane(vm, runtime, {
    enter: () => { since = Date.now(); return !(stopped ||= spent + kitMs() > RUN_MS); },
    leave: () => { spent += Date.now() - since; },
  }, store);
  let faulted = false;
  let freed = false;
  const free = (): void => {
    if (freed) return;
    freed = true;
    membrane.close();
    if (faulted) return;
    try { vm.dispose(); runtime.dispose(); } catch { retire(used); }
  };

  const built = vm.evalCode(wrap(code, names), 'script');
  if (built.error) {
    const dumped = vm.dump(built.error) as { name?: unknown; message?: unknown } | string | null;
    built.error.dispose();
    free();
    return { error: typeof dumped === 'object' && dumped !== null ? `${String(dumped.name)}: ${String(dumped.message)}` : String(dumped) };
  }
  const fn = built.value;
  return {
    run: (values) => membrane.run(fn, values).catch((err: unknown) => {
      // Only this module's own interrupt marks the engine as stopped mid-run: an error's name is the script's to choose.
      if (stopped) { faulted = true; retire(used); }
      throw stopped ? new Error(`the script used up its ${RUN_MS / 1000} s of running time and was stopped`) : err;
    }),
    spent: () => stopped || spent + kitMs() > RUN_MS,
    restore: () => membrane.restore(),
    plain: (message) => membrane.plain(message),
    dispose: () => {
      if (!faulted && !freed) fn.dispose();
      free();
    },
  };
}

/** The script line an error rose from, read off the script's own stack. */
export function scriptLine(err: unknown): number | undefined {
  const at = /\bscript:(\d+)/.exec(guestStack(err) ?? '');
  const line = at ? Number(at[1]) - WRAP_LINES : undefined;
  return line !== undefined && line >= 1 ? line : undefined;
}
