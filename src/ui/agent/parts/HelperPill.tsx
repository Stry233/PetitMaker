import type { CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import { cursors, radii } from '../../design/styles';
import { INK, INSET } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { HELPER_MARK, HELPER_WORD, type JobHelper } from '../derive/helpers';
import { HelperMark } from '../glyphs/HelperMark';
import { useLookAt } from '../site/marks';
import { text, TWO_LINES } from './text';

/** The pill's height with its label on one line, and the room it keeps above and below a label on two. */
const PILL = 36;
const PILL_PAD = 4;

/** A helper as one pill: its mark, its label and its state word; the label wraps before the word gives way. A press opens the helper's record;
 *  the pointer resting on it, a hold or focus marks its area on the map. */
export function HelperPill({ helper, testId, phase = 0, style, onOpen }: {
  helper: JobHelper;
  testId: string;
  /** Where the mark's loop starts, in seconds, so pills side by side do not move as one. */
  phase?: number;
  style?: CSSProperties;
  onOpen(callId: string): void;
}) {
  const t = useT();
  const { callId, ordinal, view } = helper;
  const look = useLookAt(view.area);
  return (
    <ActionButton
      interaction="row" data-testid={testId} data-state={view.state} {...look.bind}
      onClick={() => { look.clear(); onOpen(callId); }}
      style={{ border: 'none', background: INSET, borderRadius: radii.pill, color: INK, minHeight: PILL, padding: `${PILL_PAD}px 12px ${PILL_PAD}px 8px`, display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', minWidth: 0, textAlign: 'left', cursor: cursors.clickable, ...style }}
    >
      <HelperMark ordinal={ordinal} state={HELPER_MARK[view.state]} size={22} phase={phase} />
      <span style={{ ...text.label, ...TWO_LINES, flex: '1 1 auto', minWidth: 0 }}>{view.label}</span>
      <span style={{ ...text.note, flex: 'none' }}>{t(HELPER_WORD[view.state])}</span>
    </ActionButton>
  );
}
