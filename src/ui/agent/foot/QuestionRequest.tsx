import { useEffect, useState, type ReactNode } from 'react';
import type { AskRecord } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { visuallyHidden } from '../../design/styles';
import type { QuestionRound } from '../derive/request';
import type { GateReply } from '../panel-shell-props';
import { ActionCell } from '../parts/ActionCell';
import { ANSWER_GAP } from './metrics';
import { AnswerRow } from './AnswerRow';
import { text } from '../parts/text';

/** The gap between a question's option rows, in px. */
const OPTION_GAP = ANSWER_GAP;

/** Two answers that read the same, whatever their case, spacing and punctuation. */
const sameWords = (a: string, b: string): boolean => {
  const bare = (words: string): string => words.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return bare(a) === bare(b);
};

/** The row every question ends on, which leaves the choice to the assistant. */
const DECIDE = -1;

/**
 * The oldest open question as the cell that answers it: a plan to approve or send back, a change to
 * approve or decline, or answers to choose among. Typed words answer any of
 * them from the field, except a change an agent outside the app asks about, which is approved or declined. Among answers a press chooses and Submit answers with the choice; the last
 * row is the panel's own and leaves the choice to the assistant; words begun in the field take the
 * choice back, since Send answers with them.
 */
export function QuestionRequest({ ask, following, round, demoted, outside = false, picture, onAnswer }: {
  ask: AskRecord;
  /** How many open questions wait behind this one. */
  following: number;
  /** The question's place in its round, which its cell shows in place of the line under it. */
  round?: QuestionRound;
  /** Words wait in the field, so Enter belongs to them. */
  demoted: boolean;
  /** An agent outside the app asks: no field stands to answer in words, so the change is approved or declined. */
  outside?: boolean;
  /** The place a change names, drawn by the renderer's owner. */
  picture?: ReactNode;
  onAnswer(reply: GateReply): void;
}) {
  const t = useT();
  // The answer chosen and the question it was chosen for; a choice never outlives its question.
  const [choice, setChoice] = useState<{ gateId: string; row: number } | null>(null);
  useEffect(() => { if (demoted) setChoice(null); }, [demoted]);
  const chosen = choice !== null && choice.gateId === ask.gateId && !demoted ? choice.row : null;
  const approve = { label: t('agent.gate_approve'), testId: 'request-approve', act: () => onAnswer('allow') };
  let cell: ReactNode;
  if (ask.scope === 'plan') {
    cell = (
      <ActionCell
        testId="request-question"
        tone="ask"
        // The body lists the stages, so the request only asks for the verdict.
        title={t('agent.plan_gate_ask')}
        detail={t('agent.plan_gate_note')}
        demoted={demoted}
        primary={approve}
        secondary={{ label: t('agent.plan_gate_skip'), testId: 'request-decline', act: () => onAnswer('skip') }}
      />
    );
  } else if (ask.quickAnswers && ask.quickAnswers.length > 0) {
    const decide = t('agent.ask_decide');
    const answers = ask.quickAnswers.filter((words) => !sameWords(words, decide));
    const pick = (index: number) => () => setChoice({ gateId: ask.gateId, row: index });
    const row = (index: number, words: string, testId: string) => (
      <AnswerRow key={index} testId={testId} words={words} chosen={chosen === index} onPick={pick(index)} />
    );
    cell = (
      <ActionCell
        testId="request-question"
        tone="ask"
        title={ask.summary}
        described={t('agent.ask_own_answer')}
        {...(round ? { count: `${round.at} / ${round.of}` } : {})}
        page={ask.gateId}
        primary={{
          label: t('agent.ask_submit'), testId: 'request-submit',
          ...(chosen === null ? { refused: t('agent.ask_choose_first') } : {}),
          act: () => { if (chosen !== null) onAnswer({ words: chosen === DECIDE ? decide : answers[chosen]! }); },
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: OPTION_GAP }}>
          {answers.map((words, i) => row(i, words, 'request-answer'))}
          {row(DECIDE, decide, 'request-decide')}
        </div>
      </ActionCell>
    );
  } else {
    cell = (
      <ActionCell
        testId="request-question"
        tone="ask"
        title={ask.summary}
        detail={t(outside ? 'agent.gate_refuse_note_outside' : 'agent.gate_refuse_note')}
        {...(picture !== undefined && picture !== null ? { picture } : {})}
        demoted={demoted}
        primary={approve}
        secondary={{ label: t('agent.gate_skip'), testId: 'request-decline', act: () => onAnswer('skip') }}
        {...(ask.offersRest && !outside ? { tertiary: { label: t('agent.gate_approve_rest'), testId: 'request-approve-rest', act: () => onAnswer('allow-rest') } } : {})}
      />
    );
  }
  return (
    <>
      {cell}
      {following > 0 && (
        // A cell that shows its place in the round keeps the sentence for a screen reader alone.
        <p data-testid="request-following" style={round ? visuallyHidden : { ...text.note, flex: 'none', textAlign: 'center', marginTop: 8 }}>
          {t('agent.request_more_questions', { n: following })}
        </p>
      )}
    </>
  );
}
