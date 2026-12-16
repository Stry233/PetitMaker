import { useId, type ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { cursors } from '../../design/styles';
import { ACTIVE, INSET, MUTED, PLATE } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { LoadingDots } from '../../primitives/marks/LoadingDots';
import type { ThoughtTape } from '../derive/now';
import { CELL_RADIUS, nest } from '../panel-skin';
import { Cell } from '../parts/Cell';
import { Disc } from '../parts/Disc';
import { THOUGHT_LINE, ThoughtStream } from '../parts/ThoughtStream';
import { FIGURES, ONE_LINE, text } from '../parts/text';

/** The cell's padding, and the lines of reasoning its window shows. */
const PAD = 6;
const NOW_LINES = 4;
/** The reasoning's seat under the step in hand: its gap above and its own padding. */
const SEAT_BOX = { margin: '4px 0 0', padding: '4px 8px 6px' } as const;
/** One of the waiting dots, in px. */
const WAITING_DOT = 5;
/** The disc the step in hand's glyph stands on, in px. */
const DISC = 28;

/** What the assistant is doing and thinking this moment: the step in hand, and under it the model's
 *  own reasoning as it arrives. A press on the reasoning opens the whole record. */
export function NowCell({ glyph, head, sub, live, working, thought, openLabel, onOpen }: {
  /** The step's glyph, already playing or at rest. */
  glyph: ReactNode;
  head: string;
  sub: string;
  /** The step is at work now. */
  live: boolean;
  /** The job proceeds, so words may yet arrive. */
  working: boolean;
  thought: ThoughtTape;
  openLabel?: string;
  onOpen?(): void;
}) {
  const reduced = useReducedMotionConfig() === true;
  const says = useId();
  // A model that shows no reasoning leaves the window nothing to hold: until words arrive it stands one line tall with the
  // waiting dots, and a job that does not proceed has no seat for them at all.
  const wordless = thought.words === '';
  const words = (
    <div style={{ position: 'relative', height: THOUGHT_LINE * (wordless ? 1 : NOW_LINES), overflow: 'hidden', transition: cssMotion('panel.detail.unfold', ['height'], reduced) }}>
      <ThoughtStream words={thought.words} streaming={thought.streaming} lines={NOW_LINES} />
      {wordless ? <div data-testid="stage-now-waiting" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center' }}><LoadingDots color={MUTED} size={WAITING_DOT} /></div> : null}
    </div>
  );
  const seated = !wordless || working;
  return (
    <Cell testId="stage-now" data-live={live} pad={PAD}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, padding: '0 2px' }}>
        <Disc size={DISC} fill={live ? ACTIVE : PLATE} style={{ transition: cssMotion('panel.repaint', ['background-color'], reduced) }}>{glyph}</Disc>
        <span data-testid="stage-now-head" title={head} style={{ ...text.label, flex: '0 1 auto', minWidth: 0, ...ONE_LINE }}>{head}</span>
        <span title={sub} style={{ ...text.note, flex: '1 1 0', minWidth: 0, ...ONE_LINE, ...FIGURES }}>{sub}</span>
      </div>
      {!seated ? null : onOpen ? (
        <ActionButton
          interaction="row" data-testid="stage-now-open" title={openLabel} {...(openLabel !== undefined ? { 'aria-describedby': says } : {})} onClick={onOpen} fill={INSET} hoverFill={PLATE}
          style={{ display: 'block', width: '100%', boxSizing: 'border-box', border: 'none', textAlign: 'left', ...SEAT_BOX, borderRadius: nest(CELL_RADIUS, PAD), cursor: cursors.clickable }}
        >
          {words}
          {openLabel !== undefined ? <span id={says} hidden>{openLabel}</span> : null}
        </ActionButton>
      ) : <div style={SEAT_BOX}>{words}</div>}
    </Cell>
  );
}
