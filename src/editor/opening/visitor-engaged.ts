/** The visitor setting to work: a surface they chose standing open, as ui publishes it, or their
 *  first edit since a watch began. The saved-map offer and the greetings of a visit give way to it. */
import { createSignal } from '../../core/base/signal';
import type { CommandExecutor } from '../../core/commands/command-executor';
import { useEditorStore } from '../../state/store';
import { watchUndoDepth } from '../operations/undo-depth';
const chosenSurfaces = createSignal(false);

/** ui's half of the visitor setting to work: whether a surface they chose (a mode, the menu, the
 *  assistant, any window but What's new) stands open, as `state/onboarding/greetings.ts:shellEngagedIn` reads it. */
export function publishChosenSurfaces(open: boolean): void {
  if (chosenSurfaces.get() !== open) chosenSurfaces.emit(open);
}

/** Whether a surface the visitor chose stands open now. */
export function chosenSurfacesOpen(): boolean {
  return chosenSurfaces.get();
}

export function subscribeChosenSurfaces(listener: () => void): () => void {
  return chosenSurfaces.subscribe(() => listener());
}

/** Calls `onEngaged` once, when the visitor has set to work: a surface they chose stands open, now
 *  or later, or their first edit since this watch began (`watchFirstEdit`). The greetings of a visit
 *  give way to it alike. Returns the stop. */
export function watchVisitorEngaged(onEngaged: () => void): () => void {
  let done = false;
  let stop = (): void => {};
  const engaged = (): void => {
    if (done) return;
    done = true;
    stop();
    onEngaged();
  };
  const offEdit = watchFirstEdit(engaged);
  const offSurfaces = chosenSurfaces.subscribe((open) => { if (open) engaged(); });
  stop = () => { offEdit(); offSurfaces(); };
  if (chosenSurfaces.get()) engaged();
  return () => { done = true; stop(); };
}
/** Calls `onEdit` once the visitor's own work reaches the live map: its undo stack grew past the
 *  depth it had when watched, which opening a map never does, outside a Show me's loan. Follows the executor a map change
 *  installs; returns the stop. */
export function watchFirstEdit(onEdit: () => void): () => void {
  let executor: CommandExecutor | null = null;
  let off = (): void => {};
  const bind = (): void => {
    const s = useEditorStore.getState();
    if (s.commandExecutor === executor) return;
    off();
    off = () => {};
    executor = s.commandExecutor;
    if (!executor) return;
    const base = executor.historyDepth();
    // A try on a map a Show me has on loan is taken back with the loan, so it is no work of the visitor's.
    off = watchUndoDepth(s.eventBus, executor, (depth) => { if (depth > base && useEditorStore.getState().tourBorrow === null) onEdit(); });
  };
  const offStore = useEditorStore.subscribe(bind);
  bind();
  return () => { offStore(); off(); };
}
