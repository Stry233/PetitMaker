import type { CSSProperties, ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { cursors } from '../../design/styles';
import { INSET } from '../../design/tokens';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { CELL_RADIUS, nest, statePaper } from '../panel-skin';
import { TWO_LINES, text } from '../parts/text';

/** The side of a row's picture. */
const ROW_PICTURE = 64;
/** The padding around a row's picture and words. */
const ROW_PAD = 8;

const ROW_STYLE: CSSProperties = {
  width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12,
  padding: ROW_PAD, border: 'none', borderRadius: CELL_RADIUS, textAlign: 'left',
};

const PICTURE_STYLE: CSSProperties = {
  position: 'relative', display: 'block', flex: 'none', width: ROW_PICTURE, height: ROW_PICTURE, overflow: 'hidden',
  borderRadius: nest(CELL_RADIUS, ROW_PAD),
};

/**
 * One thing on offer: its picture where it has one, its name and a caption beneath. With `onPick` it
 * is a control that takes the offer; one of a set that keeps its choice passes `chosen` and reads as
 * pressed while it is. Without `onPick` it is an inert sample. It stands on the window's plate, its
 * name on up to two lines.
 */
export function PictureRow({ testId, picture, name, caption, chosen, onPick }: {
  testId: string;
  picture?: ReactNode;
  name: string;
  caption?: string;
  /** Whether the row is the one chosen; absent for a row that keeps no choice. */
  chosen?: boolean;
  onPick?(): void;
}) {
  const reduced = useReducedMotionConfig() === true;
  const content = (
    <>
      {picture !== undefined && picture !== null && <span style={PICTURE_STYLE}>{picture}</span>}
      <span style={{ flex: 1, minWidth: 0 }}>
        <span title={name} style={{ ...text.label, ...TWO_LINES }}>{name}</span>
        {caption !== undefined && <span style={{ ...text.note, display: 'block', marginTop: 4 }}>{caption}</span>}
      </span>
    </>
  );
  if (!onPick) return <div data-testid={testId} style={{ ...ROW_STYLE, background: INSET }}>{content}</div>;
  return (
    <ActionButton
      interaction="row"
      data-testid={testId}
      {...(chosen !== undefined ? { 'aria-pressed': chosen } : {})}
      onClick={onPick}
      style={{
        ...ROW_STYLE, cursor: cursors.clickable, background: chosen === true ? statePaper.ask : INSET,
        transition: cssMotion('panel.repaint', ['background-color'], reduced),
      }}
    >
      {content}
    </ActionButton>
  );
}
