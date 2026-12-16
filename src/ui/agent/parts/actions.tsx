import { forwardRef, type CSSProperties, type ReactNode } from 'react';
import { INSET, PLATE } from '../../design/tokens';
import { ActionButton, type ActionButtonProps } from '../../primitives/controls/ActionButton';

/** A row of actions on one line; an action too wide for it takes a line of its own, whole. */
export const ACTION_ROW: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8 };

const ACTION: CSSProperties = {
  minWidth: 0, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, whiteSpace: 'nowrap',
};

/** Whose row an action stands in: a cell's, or the footer of a screen that carries its own. */
type Row = 'cell' | 'screen';

/** In a cell the leading action takes the room its row has to spare, and the way out beside it grows only on a line of its own. */
const LEADS: CSSProperties = { flex: '1000 1 auto', padding: '0 20px' };
const WAY_OUT: CSSProperties = { flex: '1 1 auto', padding: '0 16px' };
/** A screen's footer shares its spare room two to one. */
const FOOT_LEADS: CSSProperties = { flex: '2 1 auto', padding: '0 14px' };
const FOOT_WAY_OUT: CSSProperties = { flex: '1 1 auto', padding: '0 12px' };
/** Equal shares while each holds its words; one that does not keeps them whole, and the row wraps. */
const EVEN: CSSProperties = { flex: '1 1 0', minWidth: 'max-content', padding: '0 14px' };

type ActionProps = Omit<ActionButtonProps, 'appearance' | 'style'> & {
  /** A glyph or logo ahead of the label. */
  icon?: ReactNode;
  row?: Row;
  'data-testid'?: string;
};

/** The action a cell or a screen ends on. */
export const PrimaryAction = forwardRef<HTMLButtonElement, ActionProps>(function PrimaryAction({ icon, row = 'screen', children, ...props }, ref) {
  return (
    <ActionButton {...props} ref={ref} appearance="primary" style={{ ...ACTION, ...(row === 'cell' ? LEADS : FOOT_LEADS) }}>
      {icon}{children as ReactNode}
    </ActionButton>
  );
});

/** The way out beside a primary action, on the cream it does not stand on; in a cell it is as wide as its words. */
export const QuietAction = forwardRef<HTMLButtonElement, ActionProps & {
  on?: 'plate' | 'cell';
  /** Stands where a cell's primary would, with its share of the row. */
  lead?: boolean;
  /** One of several of equal standing, which share their row evenly. */
  even?: boolean;
}>(function QuietAction({ icon, row = 'screen', on = 'plate', lead = false, even = false, children, ...props }, ref) {
  const share = even ? EVEN : lead ? LEADS : row === 'cell' ? WAY_OUT : FOOT_WAY_OUT;
  return (
    <ActionButton {...props} ref={ref} appearance="secondary" style={{ ...ACTION, ...share, background: on === 'cell' ? PLATE : INSET }}>
      {icon}{children as ReactNode}
    </ActionButton>
  );
});
