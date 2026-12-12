import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { amplitude, framerMotion, NO_MOTION, outMotion } from '../../design/motion';
import { PANEL_GAP, recede } from '../panel-skin';

/** React 18 passes `inert` through only as a string attribute. */
const OUT_OF_REACH: object = { inert: '' };

/**
 * One view at a time in the window's scroll area. `depth` says how deep a view lies (the welcome, a
 * job, a record under it, the settings over all): a deeper view arrives from the side the user went
 * to, a shallower one from the other, and a change at one depth only fades. The old view leaves, in
 * half the time, before the new one arrives, and the new one starts at its top. A view set `aside` stays, quieter and out
 * of reach, while the user's attention is asked for elsewhere.
 */
export function ViewSwap({ showing, depth, aside = false, scroller, onStands, onArrived, children }: {
  /** Names the view: another name is another view. */
  showing: string;
  depth: number;
  aside?: boolean;
  scroller: RefObject<HTMLElement | null>;
  /** The view named now stands in the window, told before it is painted: the one before it has left. */
  onStands?(): void;
  /** A view has taken the place of another. */
  onArrived?(): void;
  children: ReactNode;
}) {
  const reduced = useReducedMotionConfig() === true;
  const [was, setWas] = useState({ showing, depth, way: 0 });
  if (was.showing !== showing) setWas({ showing, depth, way: Math.sign(depth - was.depth) });
  const way = was.showing === showing ? was.way : Math.sign(depth - was.depth);
  return (
    <AnimatePresence mode="wait" initial={false} onExitComplete={() => { if (scroller.current) scroller.current.scrollTop = 0; }}>
      <motion.div
        key={showing}
        data-testid="panel-view"
        data-view={showing}
        {...(aside ? OUT_OF_REACH : null)}
        initial={reduced ? false : { opacity: 0, x: way * amplitude('panel.zone.swap') }}
        animate={{ opacity: aside ? recede.apart : 1, x: 0 }}
        exit={{ opacity: 0, transition: reduced ? NO_MOTION : outMotion('panel.zone.swap') }}
        transition={framerMotion('panel.zone.swap', reduced)}
        style={{ display: 'flex', flexDirection: 'column', gap: PANEL_GAP, flex: '1 0 auto' }}
      >
        <Arrival onStands={onStands} onArrived={onArrived} />
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** Tells the swap's owner that this view stands, once: before its first paint, and again after it. */
function Arrival({ onStands, onArrived }: { onStands: (() => void) | undefined; onArrived: (() => void) | undefined }) {
  const tell = useRef({ onStands, onArrived });
  tell.current = { onStands, onArrived };
  useLayoutEffect(() => { tell.current.onStands?.(); }, []);
  useEffect(() => { tell.current.onArrived?.(); }, []);
  return null;
}
