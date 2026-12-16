/** An upright panel's seam handle held, dragged and let go: the panel follows the finger past React and
 *  settles where it was set down or, thrown, at one of its stops, on one spring, as a native sheet does. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useReducedMotionConfig } from 'framer-motion';
import { flingProgress, seconds } from '../../../design/motion';
import { BAR_PANEL_DRAG_VAR } from '../shelf/ShelfBand';

/** How far ahead along the finger's speed a release reads where a throw lands, in seconds: a native
 *  scroll view's deceleration (0.998 a ms) carries a throw about half a second of its speed. */
const THROW_S = 0.5;

/** The slowest a release throws at, in frame px a millisecond: let go slower, the panel stays at the
 *  height the finger left it (`free`), as a hand setting it there means. */
const THROW_SPEED = 0.4;

/** A native scroll view's resistance past either end: a finger moving `x` past it moves the edge
 *  `(1 - 1 / (x * RUBBER / d + 1)) * d`, about `RUBBER` of the way at first, never past `d`. */
const RUBBER = 0.55;

/** Where a height of `h` frame px is drawn, held past `least` or `most` against the rubber band's
 *  resistance over a reach of `stretch` frame px. */
function rubberBand(h: number, least: number, most: number, stretch: number): number {
  const resist = (over: number) => (1 - 1 / ((over * RUBBER) / stretch + 1)) * stretch;
  if (h > most) return most + resist(h - most);
  if (h < least) return least - resist(least - h);
  return h;
}

/** The stop nearest `at` among `stops`. */
export function nearestStop(stops: readonly number[], at: number): number {
  return stops.reduce((best, stop) => (Math.abs(stop - at) < Math.abs(best - at) ? stop : best), stops[0] ?? at);
}

/**
 * `stops` are the heights the panel rests at, in frame px, least to most; `pick` chooses the one a
 * release whose throw lands at a height rests at (the nearest by default), and `free` the height a
 * release slower than `THROW_SPEED`, a cancel or a press caught mid-settle rests at, from where the
 * finger left it (without it, the stop nearest there). `follow` takes a held
 * handle's drag of `dy` visual px, or null as the hold ends: on each move the `boxes` and the bar's band
 * (`BAR_PANEL_DRAG_VAR`) take the live height at once, past `least` and `most` against a rubber band's
 * resistance over `stretch`, and React hears only that the hold began and ended (`following`).
 * `release` takes the drag let go with the finger's speed (visual px a second, down positive), `cancel`
 * a drag the system took away, which rests where the finger was, `tap` a press, which moves
 * to the next stop up and from the top one back to the least, and `step` a key, the next stop up (-1)
 * or down (1). Each hands the stop to `onSettle` at once, with the speed in frame px a second and the height it sets
 * off from, so the
 * owner commits it as the settle starts; the panel then keeps following past React while it springs
 * there on `shelf.drawer.settle` from the finger's speed, and the hold ends as it lands, where the boxes
 * already stand at the committed height. A press on the handle mid-settle catches the panel where it
 * is (`grab`), and lifting it there without a drag rests it there. Reduced motion lands at once. `onBegin` hears the hold beginning, in its commit, `onMove` each live height and `onEnd` the hold ending.
 */
export function useHandleFollow(params: {
  settled: number;
  least: number;
  most: number;
  stretch: number;
  stops: readonly number[];
  pick?: (landing: number) => number;
  free?: (height: number) => number;
  zoom: number;
  boxes: () => readonly (HTMLElement | null)[];
  /** Commits the stop a settle sets off for; `'lands'` where the owner's own travel carries the change
   *  there, so the panel lands at once and the band glides to it rather than springing. */
  onSettle: (height: number, speed: number, from: number) => void | 'lands';
  onBegin?: () => void;
  /** Each height drawn, and whether a settle's spring draws it rather than the finger. */
  onMove?: (live: number, settling: boolean) => void;
  onEnd?: () => void;
}): {
  following: boolean;
  /** Whether a finger holds the handle now: following, but not settling on the spring. */
  held: boolean;
  follow: (dy: number | null) => void;
  grab: () => void;
  release: (dy: number, speed: number) => void;
  cancel: () => void;
  tap: () => void;
  step: (direction: -1 | 1) => void;
} {
  const reduced = useReducedMotionConfig() === true;
  const latest = useRef(params);
  latest.current = params;
  const [following, setFollowing] = useState(false);
  const [settling, setSettling] = useState(false);
  /** Whether a hold drives the panel now, a settle included. */
  const holding = useRef(false);
  /** The settled height as the hold began, which the band's claim keeps until the hold ends. */
  const base = useRef(params.settled);
  /** The height drawn now, and the one a drag's moves are measured from. */
  const live = useRef(params.settled);
  const from = useRef(params.settled);
  /** The settle's frame while one runs, and whether a press caught one where it stood. */
  const spring = useRef<number | null>(null);
  const caught = useRef(false);
  // A hold starts from no offset, whatever one before it left.
  useLayoutEffect(() => {
    if (following) document.documentElement.style.removeProperty(BAR_PANEL_DRAG_VAR);
  }, [following]);
  useEffect(() => () => { if (spring.current !== null) cancelAnimationFrame(spring.current); }, []);

  const stopSpring = () => {
    if (spring.current !== null) cancelAnimationFrame(spring.current);
    spring.current = null;
  };
  const draw = (h: number, settling = false) => {
    live.current = h;
    for (const el of latest.current.boxes()) if (el) el.style.height = `${h}px`;
    document.documentElement.style.setProperty(BAR_PANEL_DRAG_VAR, `${h - base.current}px`);
    latest.current.onMove?.(h, settling);
  };
  // The hold is committed before the first move writes, so the panel's size is claimed as it stood
  // before the hold and no move of the finger is lost waiting for React.
  const begin = () => {
    if (holding.current) return;
    holding.current = true;
    base.current = live.current = from.current = latest.current.settled;
    flushSync(() => { setFollowing(true); latest.current.onBegin?.(); });
  };
  const end = () => {
    stopSpring();
    if (!holding.current) return;
    holding.current = false;
    const { boxes, settled, onEnd } = latest.current;
    for (const el of boxes()) if (el) el.style.height = `${settled}px`;
    live.current = settled;
    setFollowing(false);
    setSettling(false);
    onEnd?.();
  };
  const settleTo = (target: number, speed: number) => {
    const { onSettle } = latest.current;
    if (reduced || !holding.current && Math.abs(target - latest.current.settled) < 0.5) {
      onSettle(target, speed, live.current);
      end();
      return;
    }
    begin();
    stopSpring();
    caught.current = false;
    setSettling(true);
    if (onSettle(target, speed, live.current) === 'lands') { end(); return; }
    const start = live.current, way = target - start;
    if (Math.abs(way) < 0.5) { draw(target); end(); return; }
    const length = seconds('shelf.drawer.settle') * 1000;
    // The finger's speed in shares of the way a duration, which the spring sets off at.
    const share = (speed * length) / 1000 / way;
    const t0 = performance.now();
    const frame = (now: number) => {
      const s = Math.max(0, now - t0) / length;
      draw(start + way * flingProgress('shelf.drawer.settle', s, share), true);
      if (s >= 1) { end(); return; }
      spring.current = requestAnimationFrame(frame);
    };
    spring.current = requestAnimationFrame(frame);
  };
  /** Where the panel rests when nothing throws it, standing at `h`. */
  const restFor = (h: number) => {
    const { free, least, most } = latest.current;
    return free ? free(Math.min(most, Math.max(least, h))) : pickFor(h);
  };
  const pickFor = (landing: number) => (latest.current.pick ?? ((at: number) => nearestStop(latest.current.stops, at)))(landing);
  /** The height a drag of `dy` visual px draws. */
  const heightAt = (dy: number) => {
    const { least, most, stretch, zoom } = latest.current;
    return rubberBand(from.current - dy / zoom, least, most, stretch);
  };

  return {
    following,
    held: following && !settling,
    follow: (dy) => {
      if (dy === null) {
        // A drag let go where it began rests where it stands.
        if (holding.current && spring.current === null) settleTo(restFor(live.current), 0);
        return;
      }
      begin();
      draw(heightAt(dy));
    },
    grab: () => {
      if (spring.current === null) return;
      stopSpring();
      setSettling(false);
      caught.current = true;
      from.current = live.current;
    },
    release: (dy, speed) => {
      begin();
      const h = heightAt(dy);
      draw(h);
      const grows = -speed / latest.current.zoom;
      settleTo(Math.abs(grows) / 1000 < THROW_SPEED ? restFor(h) : pickFor(h + grows * THROW_S), grows);
    },
    cancel: () => {
      if (holding.current && spring.current === null) settleTo(restFor(live.current), 0);
    },
    tap: () => {
      if (caught.current) { settleTo(restFor(live.current), 0); return; }
      const { stops, settled } = latest.current;
      const at = holding.current ? live.current : settled;
      const up = stops.find((stop) => stop > at + 0.5);
      settleTo(up ?? stops[0] ?? settled, 0);
    },
    step: (direction) => {
      const { stops, settled } = latest.current;
      const at = holding.current ? live.current : settled;
      const next = direction < 0 ? stops.find((stop) => stop > at + 0.5) : [...stops].reverse().find((stop) => stop < at - 0.5);
      if (next !== undefined) settleTo(next, 0);
    },
  };
}
