/**
 * The determinate ring, for a wait whose share is known: the Spinner's drawing with its arc grown from
 * twelve o'clock to `value` instead of turning, as the Regional load disc draws its reading
 * (`shell/controls/corner/LoadMeter.tsx`). Both indicators draw from the geometry here, so they keep one
 * weight. It holds still: whoever reads the wait moves `value`. Size and colours are plain CSS px.
 */
import { ACTIVE, inkTint } from '../../design/tokens';

/** The drawing's own box, 100 units across. */
export const RING_BOX = 100;
/** The ring's width, a share of the diameter: three quarters of the Regional load disc's band (0.3),
 *  so small and large rings keep one weight. */
export const RING_WIDTH = 0.225 * RING_BOX;
export const RING_RADIUS = (RING_BOX - RING_WIDTH) / 2;
export const RING_TURN = 2 * Math.PI * RING_RADIUS;

interface ProgressRingProps {
  /** How full the ring stands, 0 to 1. */
  value: number;
  /** Outer diameter in CSS px (pre-zoom), the ring included. */
  size?: number;
  /** Arc color (the reading). */
  color?: string;
  /** Ring color (the track). */
  trackColor?: string;
}

export function ProgressRing({ value, size = 38, color = ACTIVE, trackColor = inkTint(0.15) }: ProgressRingProps) {
  const share = Math.min(1, Math.max(0, value));
  // A round cap reaches half the ring's width past each end of its dash, so the dash is drawn that
  // much shorter at each end and starts that far past twelve o'clock.
  const dash = Math.max(0, share * RING_TURN - RING_WIDTH);
  const c = RING_BOX / 2;
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${RING_BOX} ${RING_BOX}`} style={{ display: 'block', flexShrink: 0 }}>
      <circle cx={c} cy={c} r={RING_RADIUS} fill="none" stroke={trackColor} strokeWidth={RING_WIDTH} />
      {share > 0 ? (
        <circle cx={c} cy={c} r={RING_RADIUS} fill="none" stroke={color} strokeWidth={RING_WIDTH} strokeLinecap="round"
          strokeDasharray={`${dash} ${2 * RING_TURN}`} strokeDashoffset={-RING_WIDTH / 2} transform={`rotate(-90 ${c} ${c})`} />
      ) : null}
    </svg>
  );
}
