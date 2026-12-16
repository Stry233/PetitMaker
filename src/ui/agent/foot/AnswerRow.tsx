import type { CSSProperties } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { useTransition } from '../../design/motion/use-motion';
import { cursors } from '../../design/styles';
import { INK, INSET, PLATE } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { RadioMark } from '../../primitives/controls/RadioMark';
import { ANSWER_ROW } from './metrics';
import { CELL_PAD, CELL_RADIUS, nest } from '../panel-skin';
import { text } from '../parts/text';

/** The edge of the chosen row: its fill is the other rows', so the ink edge and the filled ring are what tell it. */
const CHOSEN_EDGE = `inset 0 0 0 2px ${INK}`;

const ROW: CSSProperties = {
  width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12, minHeight: ANSWER_ROW, padding: '8px 14px',
  border: 'none', borderRadius: nest(CELL_RADIUS, CELL_PAD), textAlign: 'left', cursor: cursors.clickable,
};

/**
 * One answer among those a question offers, the width of its cell: a ring ahead of its words, which
 * wrap whole however long. A press chooses it and the row reads as pressed while it is the choice:
 * edged in ink, its ring filled. Every row, the chosen one too, tints under a pointer.
 */
export function AnswerRow({ testId, words, chosen, onPick }: {
  testId: string;
  words: string;
  chosen: boolean;
  onPick(): void;
}) {
  const reduced = useReducedMotionConfig() === true;
  const repaint = useTransition('panel.repaint');
  return (
    <ActionButton
      interaction="row"
      data-testid={testId}
      aria-pressed={chosen}
      onClick={onPick}
      fill={PLATE}
      hoverFill={INSET}
      fillTransition={repaint}
      style={{ ...ROW, color: INK, boxShadow: chosen ? CHOSEN_EDGE : 'none', transition: cssMotion('panel.repaint', ['box-shadow'], reduced) }}
    >
      <RadioMark checked={chosen} motionId="panel.repaint" reduced={reduced} />
      <span style={{ ...text.label, color: 'inherit', flex: 1, minWidth: 0, display: 'block', overflowWrap: 'anywhere' }}>{words}</span>
    </ActionButton>
  );
}
