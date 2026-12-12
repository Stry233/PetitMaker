/** The live map's history: its undo depth, whose each entry is and rewinding it to a recorded watermark,
 *  as the assistant's checkpoints ask, and the map read back to a mark, as a picture of an earlier state asks. */
import type { GridState } from '../../core/model/types';
import type { SourceContext } from '../../core/provenance/types';
import { useEditorStore } from '../../state/store';
import { historyMark, mapAtMark, rewindTo, type HistoryMark } from '../operations/undo-depth';

/** Undoes the live map down to `undoIndex`; nothing before a map is loaded. */
export function rewindLiveMap(undoIndex: number): void {
  const executor = useEditorStore.getState().commandExecutor;
  if (executor) rewindTo(executor, undoIndex);
}

/** The live map's undo depth; undefined before a map is loaded. */
export function liveUndoDepth(): number | undefined {
  return useEditorStore.getState().commandExecutor?.historyDepth();
}

/** The source each entry of the live map's undo history was recorded under, oldest first, undefined
 *  for an entry a saved history brought; undefined before a map is loaded. */
export function liveUndoSources(): (SourceContext | undefined)[] | undefined {
  const executor = useEditorStore.getState().commandExecutor;
  return executor?.getUndoEntries().map((entry) => executor.sourceOf(entry));
}

/** The live map's history as it stands now; null before a map is loaded. */
export function liveHistoryMark(): HistoryMark | null {
  const { gridState, commandExecutor } = useEditorStore.getState();
  return gridState && commandExecutor ? historyMark(gridState, commandExecutor) : null;
}

/** A detached copy of the live map as it stood at `mark` (`operations/undo-depth.ts:mapAtMark`);
 *  null before a map is loaded or once its history no longer leads back there. */
export function liveMapAt(mark: HistoryMark): GridState | null {
  const { gridState, commandExecutor } = useEditorStore.getState();
  return gridState && commandExecutor ? mapAtMark(gridState, commandExecutor, mark) : null;
}
