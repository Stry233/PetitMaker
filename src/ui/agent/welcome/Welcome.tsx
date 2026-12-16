import { useReducedMotionConfig } from 'framer-motion';
import { useLocale, useT } from '../../../i18n/context';
import { useScriptedWalk } from '../../primitives/motion/use-scripted-walk';
import { PANEL_GAP } from '../panel-skin';
import { text } from '../parts/text';
import type { ProposalIdea } from './propose';
import { SLEEP } from './sleep-motion';
import { TaskList, type TaskRow } from './TaskList';
import { kindPicture, taskPicture, usePictureView } from './task-pictures';
import { TASK_POOL, taskNames, type Task } from './tasks';

/** How long the list stands between turns, in ms: twice the unconnected list's, whose rows nobody
 *  is about to press. */
const TURN_MS = SLEEP.cycle * 2;

/**
 * The connected panel at rest: a title, then the recommended tasks, the open map's own proposals
 * ahead of the pool's, each pictured as the view the map is in shows such a place. A press hands the
 * row's order to the field and sends nothing; while an agent outside the app is connected the list
 * stands as samples of what to ask that agent for.
 */
export function Welcome({ ideas, tasks = TASK_POOL, held, onOrder, title, random }: {
  ideas: readonly ProposalIdea[];
  /** The pool's tasks the open map can take: all of them where a caller names none. */
  tasks?: readonly Task[];
  /** The text the field holds, as far as the caller knows: the row whose order it is reads as chosen. */
  held: string | null;
  /** Hands an order to the field; absent where no field stands, and the rows are then inert samples. */
  onOrder?(text: string): void;
  /** The title in place of the invitation to type, where orders are given elsewhere. */
  title?: string;
  /** The source of the list's draws, where a caller fixes them. */
  random?(): number;
}) {
  const t = useT();
  const names = taskNames(useLocale());
  const view = usePictureView();
  const reduced = useReducedMotionConfig() === true;
  const beat = useScriptedWalk({ beatMs: TURN_MS, active: !reduced }, () => []);
  const rows: TaskRow[] = [
    ...ideas.map((idea) => {
      const params = { dir: t(idea.dirKey), ...idea.params };
      return { id: `${idea.kind}:${idea.dir}`, testId: 'welcome-proposal', picture: kindPicture(idea.kind, view), name: t(idea.orderKey, params), caption: t(idea.capKey, params) };
    }),
    ...tasks.map((task) => ({ id: task.id, testId: 'welcome-sample', picture: taskPicture(task.id, view), name: t(task.orderKey, names), caption: t(task.noteKey) })),
  ];
  return (
    <div data-testid="welcome" style={{ display: 'flex', flexDirection: 'column', gap: PANEL_GAP, flex: '1 1 auto', minHeight: 0 }}>
      <p data-testid="welcome-title" style={text.title}>{title ?? t('agent.welcome_title')}</p>
      <TaskList
        rows={rows}
        lead={ideas.length}
        beat={beat}
        chosen={rows.find((row) => row.name === held)?.id ?? null}
        {...(onOrder ? { onPick: (row: TaskRow) => onOrder(row.name) } : {})}
        {...(random ? { random } : {})}
      />
    </div>
  );
}
