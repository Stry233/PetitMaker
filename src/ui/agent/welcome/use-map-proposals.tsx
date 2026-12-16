/*
 * The welcome of an idle, connected panel: the open map's proposals, recomputed once map edits have
 * been quiet for a moment. A picked proposal is handed to the field as a fill, never sent.
 */
import { useCallback, useState, type ReactNode } from 'react';
import type { GridState } from '../../../core/model/types';
import { useSettledRevision } from '../../session/readings/use-map-derived';
import { useMapRevision } from '../../session/readings/use-map-revision';
import { useVersioned } from '../../primitives/render/use-versioned';
import { Welcome } from './Welcome';
import { mapProposals } from './propose';
import { TASK_POOL, offeredOn } from './tasks';

/** Debounce before recomputing the map's proposals, in ms. */
const MAP_QUIET_MS = 400;

/** The welcome for the live map `grid`, while `want`. With `sampleTitle` no field stands to take an order: the
 *  list is samples under that title. */
export function useMapProposals(grid: GridState | null | undefined, want: boolean, sampleTitle?: string): {
  proposals?: ReactNode;
  fill?: { text: string; seq: number };
  onDraft(text: string): void;
} {
  // `grid` is the live map, edited in place: hearing its edits re-renders this, so the settled
  // revision sees each one.
  useMapRevision(want && !!grid);
  const settledEpoch = useSettledRevision(grid, MAP_QUIET_MS);
  // A replacement grid must recompute even when its version counters match.
  const ideas = useVersioned(() => (want && grid ? mapProposals(grid) : []), [want, grid, settledEpoch]);
  // A planet may lack a place an order names: such a task is left out of the list.
  const tasks = useVersioned(() => (want && grid ? TASK_POOL.filter((task) => offeredOn(task, grid)) : TASK_POOL), [want, grid, settledEpoch]);

  const [fill, setFill] = useState<{ text: string; seq: number } | undefined>(undefined);
  /** The order handed to the field, for as long as the field's text is still that order. */
  const [held, setHeld] = useState<string | null>(null);
  const onDraft = useCallback((text: string) => { setHeld((order) => (order === text ? order : null)); }, []);
  const handOrder = useCallback((text: string) => {
    setFill((last) => ({ text, seq: (last?.seq ?? 0) + 1 }));
    setHeld(text);
  }, []);
  return {
    ...(want ? {
      proposals: sampleTitle === undefined
        ? <Welcome ideas={ideas} tasks={tasks} held={held} onOrder={handOrder} />
        : <Welcome ideas={ideas} tasks={tasks} held={null} title={sampleTitle} />,
    } : {}),
    ...(fill ? { fill } : {}),
    onDraft,
  };
}
