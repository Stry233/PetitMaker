import { useMemo } from 'react';
import type { JobView } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { fmtClock } from '../derive/clock';
import type { JobHelper } from '../derive/helpers';
import { processNote, type TurnInHand } from '../derive/steps';
import { timelineOf } from '../derive/timeline';
import { PANEL_GAP } from '../panel-skin';
import { useStepWords } from '../parts/step-words';
import { SheetHead } from './SheetHead';
import { Timeline, type RecordRewind } from './Timeline';

/** A job's process, turn by turn, under a head that counts its turns and its steps. */
export function ProcessSheet({ job, turn, moving = false, helpers, rewind, onBack, onOpenHelper }: {
  job: JobView;
  /** The turn the job is on out of its allowance, while it is the one in hand. */
  turn?: TurnInHand;
  moving?: boolean;
  helpers: readonly JobHelper[];
  rewind: RecordRewind;
  onBack(): void;
  onOpenHelper(callId: string): void;
}) {
  const t = useT();
  const words = useStepWords();
  const beats = useMemo(() => timelineOf(job), [job]);
  const thought = job.thought;
  const turns = thought?.turns ?? 0;
  const span = thought && turns > 0 ? fmtClock(thought.ms / 1000) : null;
  return (
    <div data-testid="process-sheet" style={{ display: 'flex', flexDirection: 'column', gap: PANEL_GAP }}>
      <SheetHead
        title={t('agent.process_title')} onBack={onBack}
        note={processNote(job, turn, t, words.join)}
        {...(span !== null ? { noteTitle: t('agent.thoughts_total', { t: span, n: turns }) } : {})}
      />
      <Timeline beats={beats} moving={moving} helpers={helpers} rewind={rewind} onOpenHelper={onOpenHelper} />
    </div>
  );
}
