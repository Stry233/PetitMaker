import { useEffect, useRef, useState, type RefObject } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { LoopRun, type Loop } from './loop';

/**
 * Plays `loop` over the named parts under `svg` for as long as it is given, starting `delay` seconds
 * in. A loop taken away or exchanged plays its round out first, so the drawing is never cut
 * mid-move. Returns the loop the drawing has caught up with: `loop` itself, except while an earlier
 * one is still playing out. Under reduced motion nothing plays.
 */
export function useLoop(svg: RefObject<SVGSVGElement | null>, loop: Loop | undefined, delay = 0): Loop | undefined {
  const reduced = useReducedMotionConfig() === true;
  const run = useRef<LoopRun | null>(null);
  const [caughtUp, setCaughtUp] = useState(loop);
  useEffect(() => {
    let current = true;
    const play = () => {
      if (!current) return;
      setCaughtUp(loop);
      if (loop && svg.current && !reduced) run.current = new LoopRun(svg.current, loop, delay);
    };
    const before = run.current;
    if (!before?.running) play();
    else if (reduced) {
      before.cancel();
      play();
    } else if (before.loop === loop) {
      before.resume();
      setCaughtUp(loop);
    } else {
      void before.settle().then(() => {
        if (run.current === before) run.current = null;
        play();
      });
    }
    return () => {
      current = false;
    };
  }, [svg, loop, delay, reduced]);
  useEffect(
    () => () => {
      run.current?.cancel();
      run.current = null;
    },
    [],
  );
  return caughtUp;
}
