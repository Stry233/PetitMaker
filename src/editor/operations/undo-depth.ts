/* The map's undo history: its depth as edits land, rewinding to a recorded watermark, and the map
 * read back to a mark without touching it. */
import { revertEntryState, type HistoryEntry } from '../../core/commands/command-apply';
import type { CommandExecutor } from '../../core/commands/command-executor';
import type { EventBus } from '../../core/commands/event-bus';
import { onMapEdited } from '../../core/commands/map-edits';
import { cloneGridState } from '../../core/model/grid-model';
import type { GridState } from '../../core/model/types';
import { onMapEditedPerFrame } from '../../state/map/edits-per-frame';
import type { EditorEvents } from '../../state/editing/events';

/**
 * Undoes down to `undoIndex`, later manual edits and selections included; one map undo may consume
 * several entries while it restores post-stroke validity. Returns how many map undos ran.
 */
export function rewindTo(executor: CommandExecutor, undoIndex: number): number {
  let steps = 0;
  while (executor.historyDepth() > undoIndex && executor.undoEdit()) steps++;
  return steps;
}

/**
 * Calls `onDepth` with the undo depth after every edit, at most once per frame with `frame`.
 * Returns the unsubscribe.
 */
export function watchUndoDepth(
  bus: EventBus<EditorEvents>, executor: CommandExecutor, onDepth: (depth: number) => void,
  opts: { frame?: boolean } = {},
): () => void {
  const notify = () => onDepth(executor.historyDepth());
  return opts.frame ? onMapEditedPerFrame(bus, notify) : onMapEdited(bus, notify);
}

/** A point in a map's history to read the map back to: the map it belongs to, how many steps stood
 *  then, and the newest of them. */
export interface HistoryMark { map: object; depth: number; top: HistoryEntry | undefined }

/** Each map's token, by its state: a mark names its map without keeping it. */
const mapTokens = new WeakMap<GridState, object>();

function tokenOf(state: GridState): object {
  const token = mapTokens.get(state) ?? {};
  mapTokens.set(state, token);
  return token;
}

const NO_EVENTS = { emit(): void {} };

/** The history of `state` as it stands now. */
export function historyMark(state: GridState, executor: CommandExecutor): HistoryMark {
  const entries = executor.getUndoEntries();
  return { map: tokenOf(state), depth: entries.length, top: entries[entries.length - 1] };
}

/**
 * A detached copy of `state` as it stood at `mark`, the steps recorded since reverted on the copy;
 * it carries no annotations (`cloneGridState`). Null once the history no longer leads back there:
 * `state` is another map, or the steps under the mark were undone.
 */
export function mapAtMark(state: GridState, executor: CommandExecutor, mark: HistoryMark): GridState | null {
  if (tokenOf(state) !== mark.map) return null;
  const entries = executor.getUndoEntries();
  if (entries.length < mark.depth || (mark.depth > 0 && entries[mark.depth - 1] !== mark.top)) return null;
  const copy = cloneGridState(state);
  for (let i = entries.length - 1; i >= mark.depth; i--) revertEntryState(entries[i]!, copy, NO_EVENTS, executor.riders);
  return copy;
}
