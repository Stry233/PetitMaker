import { useEffect, useId } from 'react';
import { takeBackStanding, type JobView, type TakeBackFacts } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { Pill } from '../../primitives/controls/Pill';
import { rewindAsk, rewindHeld } from '../derive/rollback';
import { useAskFirst } from '../parts/ask-first';
import { Icon } from '../parts/sprite';
import { text } from '../parts/text';

/**
 * The checkpoint at `index` of a job, in its record: a quiet control that rewinds the map to it, asking
 * first and stating what the press costs. While a job runs, or where the record is another map's, the
 * control stands disabled beside its reason; a checkpoint a rewind already took back says so, and one
 * with nothing left to take back shows nothing.
 */
export function RewindPoint({ job, index, facts, onRewind, onAskChange }: {
  job: JobView;
  index: number;
  facts: TakeBackFacts;
  onRewind?(job: JobView, index: number): void;
  /** Follows the question, so the record can show which steps the rewind would discard. */
  onAskChange?(asking: boolean): void;
}) {
  const t = useT();
  const why = useId();
  const standing = takeBackStanding(job, index, facts);
  const held = rewindHeld(standing);
  const label = t(index === 0 ? 'agent.rewind_to_start' : 'agent.rewind_to_here');
  const testId = 'record-rewind';
  const ask = standing.refused === undefined ? { ...rewindAsk(t, standing, label), onConfirm: () => onRewind?.(job, index) } : undefined;
  const { control, card } = useAskFirst(testId, ask);
  const asking = control['aria-expanded'];
  useEffect(() => {
    onAskChange?.(asking);
    return () => { if (asking) onAskChange?.(false); };
  }, [asking, onAskChange]);
  if (job.checkpoints[index]?.rewound === true) {
    return <div data-testid="record-point" data-rewound style={{ ...text.note, display: 'flex', alignItems: 'center', gap: 6 }}><Icon id="pw-undo-arrow" size={13} />{t('agent.step_rewound')}</div>;
  }
  if (!onRewind || standing.refused === 'nothing') return null;
  return (
    <div data-testid="record-point" data-index={index} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <Pill {...control} variant="quiet" on="plate" disabled={held !== undefined} {...(held !== undefined ? { 'aria-describedby': why } : {})} style={{ flex: 'none' }}>
        <Icon id="pw-undo-arrow" size={14} />{label}
      </Pill>
      {held !== undefined ? <span id={why} data-testid="record-rewind-why" style={{ ...text.note, flex: '1 1 0', minWidth: 120 }}>{t(held)}</span> : null}
      {card}
    </div>
  );
}
