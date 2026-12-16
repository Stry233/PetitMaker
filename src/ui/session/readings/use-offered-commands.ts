/**
 * Which commands of a list this page offers now (`editor/commands/run.ts:commandControl`), heard
 * through each one's `watch`, so a control for a command stands only where the command can run.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { commandControl, type CommandControl } from '../../../editor/commands/run';

/** The controls of the commands among `ids` offered now, by id; an unknown id is never offered.
 *  `ids` keeps its identity across renders (a module constant or a memo), since a new list
 *  subscribes afresh. */
export function useOfferedCommands(ids: readonly string[]): ReadonlyMap<string, CommandControl> {
  const controls = useMemo(() => ids.flatMap((id) => {
    const control = commandControl(id);
    return control ? [[id, control] as const] : [];
  }), [ids]);
  const watch = useMemo(() => (listener: () => void) => {
    const unwatch = controls.map(([, control]) => control.watch(listener));
    return () => { for (const stop of unwatch) stop(); };
  }, [controls]);
  // A string, so a reading that has not changed is the same snapshot.
  const offered = useSyncExternalStore(watch, () => controls.filter(([, control]) => control.offered()).map(([id]) => id).join('\n'));
  return useMemo(() => {
    const now = new Set(offered.split('\n'));
    return new Map(controls.filter(([id]) => now.has(id)));
  }, [controls, offered]);
}
