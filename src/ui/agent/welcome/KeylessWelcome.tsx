import { useEffect, useRef } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { useLocale, useT } from '../../../i18n/context';
import { useScriptedWalk } from '../../primitives/motion/use-scripted-walk';
import { useCharacterChannel } from '../character/intent';
import { PANEL_GAP } from '../panel-skin';
import { text } from '../parts/text';
import { SLEEP } from './sleep-motion';
import { TaskList } from './TaskList';
import { taskPicture, usePictureView } from './task-pictures';
import { TASK_POOL, taskNames } from './tasks';

/** How long a stir waits before another pointer pass can raise one. */
const STIR_GAP_MS = 1500;

/**
 * The panel before any provider is connected: what the assistant could do, as the recommended tasks
 * under a title, inert. The list turns once a cycle of the sleeper, who stirs under a passing pointer.
 */
export function KeylessWelcome({ random }: {
  /** The source of the list's draws, where a caller fixes them. */
  random?(): number;
} = {}) {
  const t = useT();
  const names = taskNames(useLocale());
  const view = usePictureView();
  const reduced = useReducedMotionConfig() === true;
  const character = useCharacterChannel();
  const stirredAt = useRef(0);

  useEffect(() => {
    character.setDream('zzz');
    return () => { character.setDream('off'); };
  }, [character]);

  const beat = useScriptedWalk({ beatMs: SLEEP.cycle, active: !reduced }, () => [
    [SLEEP.twitch, () => character.cue({ kind: 'garnish', moves: [SLEEP.twitchFrames] })],
    [SLEEP.resettle, () => character.cue({ kind: 'garnish', moves: [SLEEP.resettleFrames] }), SLEEP.resettleEvery],
  ]);

  const stir = (): void => {
    if (reduced) return;
    const now = performance.now();
    if (now - stirredAt.current < STIR_GAP_MS) return;
    stirredAt.current = now;
    character.cue({ kind: 'garnish', moves: [SLEEP.stirFrames] });
  };

  return (
    <div data-testid="welcome-keyless" style={{ display: 'flex', flexDirection: 'column', gap: PANEL_GAP, flex: '1 1 auto', minHeight: 0 }}>
      <p style={text.title}>{t('agent.welcome_keyless')}</p>
      <TaskList
        rows={TASK_POOL.map((task) => ({ id: task.id, testId: 'welcome-sample', picture: taskPicture(task.id, view), name: t(task.orderKey, names), caption: t(task.noteKey) }))}
        beat={beat}
        onPointerMove={stir}
        {...(random ? { random } : {})}
      />
    </div>
  );
}
