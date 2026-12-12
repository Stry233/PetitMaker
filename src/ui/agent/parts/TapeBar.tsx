/* The construction tape, a plan's one progress bar. Its stripes loop through the shell's animation
 * class; the reduced-motion setting is also read here, so a still bar renders still. */
import type { CSSProperties } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { MOTIONS } from '../../design/motion/registry';
import { radii, type PwStyle } from '../../design/styles';
import { TAPE } from '../../design/tokens';
import { recede } from '../panel-skin';

/** The tape's cycle, from the motion registry. */
const CRAWL_SECONDS = MOTIONS['panel.tape.crawl'].duration;

type TapeMode = 'indeterminate' | { fraction: number };

/** Unknown progress is a short pill at the track's start and never the whole track, so it cannot
 *  read as a finished job; a filled width always means a measured fraction. */
const INDETERMINATE_FRACTION = 0.26;

/** A held bar's fill stands where it stopped, quieter than one at work. */
const HELD_OPACITY = recede.still;

/** Stripes crawl independently of the completed fraction; held and reduced-motion bars stay still. */
export function TapeBar({ mode, held = false }: { mode: TapeMode; held?: boolean }) {
  const reduced = useReducedMotionConfig() === true;
  const indeterminate = mode === 'indeterminate';
  const fraction = indeterminate ? INDETERMINATE_FRACTION : Math.max(0, Math.min(1, mode.fraction));
  const crawling = !reduced && !held;
  const fill: CSSProperties = {
    display: 'block',
    position: 'relative',
    height: '100%',
    borderRadius: radii.pill,
    width: `${fraction * 100}%`,
    opacity: held ? HELD_OPACITY : undefined,
    transition: cssMotion('panel.tape.fill', ['width'], reduced),
    // The drifting layer is one stripe period wider than the fill, so the fill's rounded end clips it.
    overflow: 'hidden',
  };
  const stripes: PwStyle = {
    position: 'absolute',
    top: 0,
    bottom: 0,
    // The layer starts one period left of the fill and travels one period right, so the pattern lands on itself.
    left: `-${TAPE.stripeSize}px`,
    right: 0,
    backgroundImage: `repeating-linear-gradient(45deg, ${TAPE.stripeLight} 0 4px, ${TAPE.stripeDark} 4px 8px)`,
    backgroundSize: `${TAPE.stripeSize}px 100%`,
    '--pw-stripe-travel': `${TAPE.stripeSize}px`,
  };
  if (crawling) stripes.animationDuration = `${CRAWL_SECONDS}s`;
  return (
    <div
      data-testid="tape-bar"
      // A fixed-height band in a flex column must not shrink: its automatic minimum height is zero.
      style={{
        height: 10, flex: '0 0 auto', borderRadius: radii.pill,
        background: TAPE.track, overflow: 'hidden', boxShadow: 'none',
      }}
    >
      <span data-testid="tape-fill" style={fill}>
        <span data-testid="tape-stripes" className={crawling ? 'pw-stripe-drift' : undefined} style={stripes} />
      </span>
    </div>
  );
}
