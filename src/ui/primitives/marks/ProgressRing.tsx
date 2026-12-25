/**
 * The determinate ring, for a wait whose share is known: the Spinner's drawing with its arc grown from
 * twelve o'clock to `value` instead of turning, as the Regional load disc draws its reading
 * (`shell/controls/corner/LoadMeter.tsx`). Both indicators draw from the geometry here, so they keep one
 * weight. It holds still: whoever reads the wait moves `value`, or `ReadingRing` reads it each frame.
 * Size and colours are plain CSS px.
 */
import { useEffect, useReducer, useRef } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { followToward, frameDt } from '../../design/motion';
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

interface ReadingRingProps extends Omit<ProgressRingProps, 'value'> {
  /** How far the wait stands, 0 to 1, read at each frame from `performance.now()`. */
  read: (now: number) => number;
}

/** The ring for a reading read at each frame, its arc following the reading on `progress.ring` and
 *  landing on it at once under reduced motion; it redraws only when the arc has moved. */
export function ReadingRing({ read, ...ring }: ReadingRingProps) {
  const reduced = useReducedMotionConfig() === true;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const arc = useRef(read(performance.now()));
  useEffect(() => {
    let frame = 0;
    let last: number | undefined;
    let drawn = arc.current.toFixed(3);
    const tick = (at: number) => {
      const target = read(performance.now());
      arc.current = reduced ? target : followToward(arc.current, target, frameDt(last, at), 'progress.ring');
      last = at;
      const now = arc.current.toFixed(3);
      if (now !== drawn) { drawn = now; redraw(); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [read, reduced]);
  return <span data-testid="progress-ring" style={{ display: 'contents' }}><ProgressRing value={arc.current} {...ring} /></span>;
}
