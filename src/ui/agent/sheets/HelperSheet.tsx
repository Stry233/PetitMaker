import { useEffect, useMemo } from 'react';
import { MAX_TURN_ATTEMPTS } from '../../../agent/limits';
import { useT } from '../../../i18n/context';
import { DANGER_INK, INK, PLATE_INK } from '../../design/tokens';
import { Pill } from '../../primitives/controls/Pill';
import { atWork, HELPER_MARK, HELPER_WORD, type JobHelper } from '../derive/helpers';
import { retrySeconds } from '../derive/clock';
import { inHandOf, nowReading } from '../derive/now';
import { REPAIR } from '../derive/repair';
import { timelineOf } from '../derive/timeline';
import { AnimatedGlyph } from '../glyphs/AnimatedGlyph';
import { HelperMark } from '../glyphs/HelperMark';
import { PANEL_GAP } from '../panel-skin';
import { StepGlyph } from '../glyphs/StepGlyph';
import { useStepWords } from '../parts/step-words';
import { FIGURES, text } from '../parts/text';
import { LookWithin, useGoThere, useLookHere } from '../site/marks';
import { NowCell } from '../stage/NowCell';
import { SheetHead } from './SheetHead';
import { Timeline } from './Timeline';

/** One helper's record: who it is, how it stands and the way to its area on the map; the step in hand
 *  and its reasoning while it works; the plan stage it serves, its area and its turn as a caption; then
 *  its turns, and under them that it ran out of turns where it did. Its area is marked on the map while the record is open. */
export function HelperSheet({ helper, now, onBack }: {
  helper: JobHelper;
  now: number;
  onBack(): void;
}) {
  const t = useT();
  const words = useStepWords();
  const { view, ordinal, stage } = helper;
  const busy = atWork(view);
  // The now cell tells the step at work and the reasoning in hand, so the turns under it hold only what has ended.
  const inHand = useMemo(() => inHandOf(view), [view]);
  const beats = useMemo(
    () => timelineOf({ ops: view.ops, ...(view.thought ? { thought: view.thought } : {}) }, busy ? inHand : undefined),
    [view.ops, view.thought, busy, inHand],
  );
  const area = view.area;
  const look = useLookHere();
  const go = useGoThere();
  useEffect(() => {
    look(area);
    return () => look(null);
  }, [look, area]);
  const step = nowReading(view, words);
  const moving = view.state === 'working' || view.state === 'thinking';
  const wait = view.retry ? retrySeconds(view.retry, now) : null;
  return (
    <div data-testid="helper-sheet" data-state={view.state} style={{ display: 'flex', flexDirection: 'column', gap: PANEL_GAP }}>
      <SheetHead
        title={view.label} note={t(HELPER_WORD[view.state])} onBack={onBack}
        mark={<HelperMark ordinal={ordinal} state={HELPER_MARK[view.state]} size={24} />}
        extra={<Pill variant="quiet" on="plate" data-testid="helper-area" onClick={() => go(area)} style={{ flex: 'none' }}>{t('agent.helper_show')}</Pill>}
      />
      {busy ? (
        <NowCell
          // Between two steps the cell names the last one and what came of it, as the job's stage does.
          glyph={step.name !== null ? <StepGlyph name={step.name} size={15} active={moving && step.stepping} /> : <AnimatedGlyph id="thinking" size={15} active={moving} />}
          head={step.head ?? t(HELPER_WORD[view.state])}
          sub={step.sub}
          live={moving && step.stepping}
          working={moving}
          thought={inHand.tape}
        />
      ) : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* The task reads as the lead's plan names it; the brief the helper was sent is the model's own text and stays unread. */}
        <div style={{ ...text.note, ...FIGURES, display: 'flex', flexWrap: 'wrap', columnGap: 10 }}>
          {stage ? (
            <>
              <span data-testid="helper-stage" style={{ color: INK }}>{t('agent.stage_at', { n: stage.index + 1, m: stage.of })}</span>
              <span style={{ color: PLATE_INK }}>{stage.label}</span>
            </>
          ) : null}
          <span>{t('agent.helper_area', { n: area.width * area.height })}</span>
          <span data-testid="helper-turn">{t('agent.helper_turn', { n: view.turn.n, m: view.turn.of })}</span>
        </div>
        {view.state === 'retrying' && view.retry && wait !== null ? (
          <div data-testid="helper-retry" style={{ ...text.note, color: INK, ...FIGURES }}>
            {words.join([t('agent.helper_retry_in', { s: wait }), t('agent.helper_try_of', { n: view.retry.attempt, m: MAX_TURN_ATTEMPTS })])}
          </div>
        ) : null}
        {/* The head says the helper failed; this line adds the class of its error where the record names one. */}
        {view.state === 'failed' && view.errorCls ? (
          <div data-testid="helper-failed" style={{ ...text.note, color: DANGER_INK }}>{t(REPAIR[view.errorCls].errorWord)}</div>
        ) : null}
      </div>
      {/* A step's own mark gives way to the helper's area again when the pointer leaves it. */}
      <LookWithin area={area}><Timeline beats={beats} moving={moving} /></LookWithin>
      {view.state === 'capped' ? <div data-testid="helper-capped" style={text.note}>{t('agent.helper_capped')}</div> : null}
    </div>
  );
}
