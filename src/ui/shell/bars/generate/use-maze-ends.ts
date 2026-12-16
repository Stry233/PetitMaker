/** The generate shelf's view of the maze's two ends (`editor/editing/maze-ends.ts`). */
import { useEffect, useSyncExternalStore } from 'react';
import type { GridState, MacroCoord } from '../../../../core/model/types';
import { liveMazeEnds, type MazeEndsController, type MazeEndsView } from '../../../../editor/editing/maze-ends';

/** This render's view of the ends, with the page's ends the shelf's batch reads its gates from and
 *  tells of each landing (`session`) and the two things the shelf's controls ask of them. */
export type MazeEndsState = MazeEndsView & Pick<MazeEndsController, 'toggleEnds' | 'dragEnd'> & { session: MazeEndsController };

/** `scope` is the painted region or null for the whole map. */
export function useMazeEnds(maze: boolean, gridState: GridState | null, scope: MacroCoord[] | null, corridorWidth: number): MazeEndsState {
  const ends = liveMazeEnds();
  useSyncExternalStore(ends.subscribe, ends.version);
  useEffect(() => ends.start(), [ends]);
  const view = ends.view({ maze, gridState, scope, corridorWidth });
  return { ...view, session: ends, toggleEnds: ends.toggleEnds, dragEnd: ends.dragEnd };
}
