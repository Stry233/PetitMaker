import { useState } from 'react';
import { useEditorStore } from '../../../state/store';

/** Whose each step of the open map's history is (`agent/panel.ts:TakeBackFacts.byHand`). */
type HandSteps = readonly (boolean | undefined)[] | undefined;

/** What `read` answers, asked again when the history's depth, the map's executor or the session's
 *  `epoch` moves; the caller brings the reading, since only the panel's column enters the runtime. */
export function useHandSteps(read: () => HandSteps, undoDepth: number | undefined, epoch: number): HandSteps {
  const executor = useEditorStore((s) => s.commandExecutor);
  const [seen, setSeen] = useState(() => ({ undoDepth, epoch, executor, steps: read() }));
  if (seen.undoDepth === undoDepth && seen.epoch === epoch && seen.executor === executor) return seen.steps;
  const next = { undoDepth, epoch, executor, steps: read() };
  setSeen(next);
  return next.steps;
}
