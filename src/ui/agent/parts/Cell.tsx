import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { DANGER_SURFACE, INSET, TILE_PALE_YELLOW } from '../../design/tokens';
import { CELL_PAD, CELL_RADIUS } from '../panel-skin';

/** What a cell stands for: a plain part of the view, something asked of the user, or a fault. */
export type CellTone = 'inset' | 'ask' | 'danger';

/** A cell's fill, which a fade inside the cell fades to. */
export const CELL_FILL: Record<CellTone, string> = { inset: INSET, ask: TILE_PALE_YELLOW, danger: DANGER_SURFACE };

/** A recessed cell on the window's plate, told from the plate by its fill and never by a border. */
export function Cell({ children, tone = 'inset', pad = CELL_PAD, testId, style, ...rest }: {
  children: ReactNode;
  tone?: CellTone;
  /** The cell's padding, where its content needs another than the house one. */
  pad?: CSSProperties['padding'];
  testId?: string;
  style?: CSSProperties;
} & Omit<HTMLAttributes<HTMLDivElement>, 'style' | 'children'>) {
  const reduced = useReducedMotionConfig() === true;
  return (
    <div
      {...rest}
      data-testid={testId}
      style={{ background: CELL_FILL[tone], borderRadius: CELL_RADIUS, padding: pad, transition: cssMotion('panel.repaint', ['background-color'], reduced), ...style }}
    >
      {children}
    </div>
  );
}
