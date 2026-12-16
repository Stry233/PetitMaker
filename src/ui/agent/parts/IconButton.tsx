import { forwardRef, type CSSProperties } from 'react';
import { ACTIVE, INK, INSET, PLATE } from '../../design/tokens';
import { radii } from '../../design/styles';
import { windowIconButton } from '../../design/window-skin';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { useNameReveal } from '../../primitives/callout/use-name-reveal';
import { Icon, type IconId } from './sprite';
import { edge, panelTint } from '../panel-skin';

/** The panel's one icon-control size, in frame px. */
const ICON_BUTTON = 28;

/** The free panel's dock disc; it hangs half its own width past the plate's right edge. */
export const PIN_KNOB = { size: ICON_BUTTON } as const;
export const PIN_KNOB_OUT = PIN_KNOB.size / 2;

/** Where the control stands, which gives its shape: a chip among the dock's controls, the dock's
 *  knob across the plate's corner, or a round control on the plate or on a state's paper. */
type Seat = 'chip' | 'knob' | 'plate' | 'paper';

interface IconButtonProps {
  testId: string;
  icon: IconId;
  label: string;
  seat?: Seat;
  'data-act'?: string;
  disabled?: boolean;
  /** The control wears the lit fill. */
  lit?: boolean;
  /** The control is a toggle and this is its state, which lights it and is announced. */
  pressed?: boolean;
  onClick?: () => void;
}

const BOX: CSSProperties = {
  position: 'relative', width: ICON_BUTTON, height: ICON_BUTTON, flex: '0 0 auto', padding: 0,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'none',
};

/** The window's round control without its fill, which the button's hover tint owns. */
const { background: _fill, ...DISC } = windowIconButton;
const ROUND: CSSProperties = { ...DISC, position: 'relative' };

const SEAT: Record<Seat, { style: CSSProperties; fill: string; glyph: number }> = {
  chip: { style: { ...BOX, border: 'none', borderRadius: radii.chip, color: INK }, fill: panelTint.chip, glyph: 16 },
  knob: { style: { ...BOX, border: edge, borderRadius: radii.pill, color: INK }, fill: PLATE, glyph: 16 },
  plate: { style: ROUND, fill: INSET, glyph: 17 },
  paper: { style: ROUND, fill: PLATE, glyph: 17 },
};

/** One pressable glyph, with the house yellow as the press and hover rather than as a resting state.
 *  Its name hangs below it in touch mode: the panel's glyph controls stand along its top. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  testId, icon, label, seat = 'chip', disabled = false, lit = false, pressed, onClick, ...rest
}, ref) {
  const { style, fill, glyph } = SEAT[seat];
  const name = useNameReveal(label, 'below');
  return (
    <ActionButton
      ref={ref}
      {...(seat === 'plate' || seat === 'paper' ? { interaction: 'tile' as const } : {})}
      data-testid={testId}
      data-icon={icon}
      data-act={rest['data-act']}
      aria-label={label}
      {...(pressed !== undefined ? { 'aria-pressed': pressed } : {})}
      {...name.bind}
      disabled={disabled}
      fill={seat !== 'knob' && (lit || pressed === true) ? ACTIVE : fill}
      hoverFill={ACTIVE}
      onClick={onClick}
      style={style}
    >
      <Icon id={icon} size={glyph} />
      {name.bubble}
    </ActionButton>
  );
});
