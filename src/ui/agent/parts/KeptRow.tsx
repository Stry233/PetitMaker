import type { CSSProperties, ReactNode } from 'react';
import { MUTED, TRACK } from '../../design/tokens';
import { CELL_PAD } from '../panel-skin';
import { Icon, type IconId } from './sprite';
import { ONE_LINE, text } from './text';

/** A kept row is a fingertip tall; its pill stands this far from the cell's end. */
const KEPT_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, height: 48 };
const KEPT_END = 8;

/** The padding of a cell that holds kept rows, so each row's pill stands `KEPT_END` from the cell's end. */
export const KEPT_CELL_PAD = `0 ${KEPT_END}px 0 ${CELL_PAD}px`;

/** One thing that is kept or stands: its glyph and name, a fact about it on one line, and the control that ends it. */
export function KeptRow({ icon, name, fact, factTestId, divided = false, children }: {
  icon: IconId;
  name: string;
  fact: string;
  factTestId?: string;
  /** A hairline separates it from the row above. */
  divided?: boolean;
  children: ReactNode;
}) {
  return (
    <div style={{ ...KEPT_ROW, ...(divided ? { borderTop: `1px solid ${TRACK}` } : null) }}>
      <span style={{ color: MUTED, display: 'grid', flex: 'none' }}><Icon id={icon} size={15} /></span>
      <span style={{ ...text.label, flex: 'none' }}>{name}</span>
      <span data-testid={factTestId} title={fact} style={{ ...text.note, ...ONE_LINE, flex: 1, minWidth: 0 }}>{fact}</span>
      {children}
    </div>
  );
}
