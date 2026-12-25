/**
 * A grip on a horizontal seam that a drag moves up or down, with a seam line across it while held. Its
 * owner hears each move past the pointer's drag threshold (`onDrag`, to resize live) and the drag once
 * more on release (`onRelease`, to settle it) with the finger's speed as it let go; a handle whose owner
 * moves it with the seam (`follows`) does not move itself. A press within the threshold moves nothing
 * and is a tap (`onTap`), and the arrow keys step it. The finger that takes the grip keeps it until it
 * lifts: a second finger is no grip, and only the holding pointer's cancel ends the hold.
 * A finger's hit area grows past the strip (`reach`) or, where the strip's own sides are taken, past
 * its grip (`gripReach`). Placement and what a depth means are the owner's.
 */
import { helpAttributes, type HelpTarget } from '../surface/help-target';
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { easingCss, seconds } from '../../design/motion';
import type { MotionId } from '../../design/motion/registry';
import { clientPoint } from '../../../platform/device/viewport/viewport-space';
import { timingFor, travelledPast } from '../../../platform/input/gesture-timing';
import { radii } from '../../design/styles';
import { inkTint, ON_DARK, PANEL_EDGE, rgbaOf } from '../../design/tokens';
import { TouchReach, type ReachSides } from './TouchReach';
import { useMorph } from '../morph';

/** The handle's strip and the grip drawn in it, in its own px. */
export const SEAM_HANDLE = { h: 24, grip: { w: 40, h: 5 } } as const;

/** How far back a release reads the finger's speed, in ms: the moves within it, as a native scroll view
 *  reads a fling. A finger resting longer than `SPEED_REST_MS` before it lifts throws nothing. */
const SPEED_WINDOW_MS = 100;
const SPEED_REST_MS = 50;

/** One reading of a held finger: when, by its event's clock in ms, and where, in visual px. */
interface Sample { t: number; y: number }

/** The finger's speed over the samples within `SPEED_WINDOW_MS` of the last, in visual px a second, down
 *  positive; 0 for one reading or a finger that rested before it lifted. */
function releaseSpeed(samples: readonly Sample[], at: number): number {
  const recent = samples.filter((s) => at - s.t <= SPEED_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0]!, last = recent[recent.length - 1]!;
  // A finger that stood still before lifting: its last move is a rest, not a throw.
  const lastMove = [...recent].reverse().find((s) => Math.abs(s.y - last.y) > 0.5);
  if (!lastMove || at - lastMove.t > SPEED_REST_MS || last.t - first.t <= 0) return 0;
  return ((last.y - first.y) / (last.t - first.t)) * 1000;
}

/** How long after a tap the click completing it may come, in ms. */
const TAP_CLICK_MS = 400;

/** Swallows the click completing a tap on the handle: a tap re-lays its panel at once, and a touch's
 *  click is aimed after that, at whatever then stands under the finger. */
function swallowTapClick(): void {
  if (typeof window === 'undefined') return;
  const until = performance.now() + TAP_CLICK_MS;
  const eat = (event: MouseEvent) => {
    window.removeEventListener('click', eat, true);
    if (performance.now() > until) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('click', eat, true);
  setTimeout(() => window.removeEventListener('click', eat, true), TAP_CLICK_MS);
}

/** The grip's ink: the hairline family, a little heavier so it reads as something to hold, and the
 *  same weight of the light ink on a dark plate. */
const GRIP_INK = { light: inkTint(0.2), dark: rgbaOf(ON_DARK, 0.35) } as const;

export function SeamHandle({
  label, zoom, value, clamp, onDrag, onRelease, onGrab, onTap, onCancel, onStep, follows = false, style, reach = { top: false }, gripReach, plate = 'light', testId, morph, arrive, helpTarget, marks,
}: {
  /** The separator's accessible name. */
  label: string;
  /** Visual px per own px, which a drag in visual px is drawn at. */
  zoom: number;
  /** What the seam's position reads as, for assistive technology. */
  value: { now: number; min: number; max: number };
  /** Keeps a drag of `dy` visual px (down positive) within where the seam may stand. */
  clamp: (dy: number) => number;
  /** Each move of a drag past its pointer's drag threshold, `dy` visual px down and clamped; null once
   *  the drag ends, after `onRelease`. */
  onDrag?: (dy: number | null) => void;
  /** A drag let go past its pointer's drag threshold, `dy` visual px down, clamped and not zero, and the
   *  finger's speed as it lifted (`releaseSpeed`), visual px a second down. */
  onRelease: (dy: number, speed: number) => void;
  /** A pointer took the grip, before it has moved: an owner settling the seam catches it there. */
  onGrab?: () => void;
  /** A press let go within its pointer's drag threshold. */
  onTap?: () => void;
  /** The system took the press away (a cancel or a lost capture), `dy` visual px down its last move past
   *  the threshold, or 0, before `onDrag` hears null; without it the drag only ends. */
  onCancel?: (dy: number) => void;
  /** The owner moves the handle with the seam it resizes, so the handle draws no travel of its own. */
  follows?: boolean;
  /** An arrow key: -1 up, 1 down. */
  onStep: (direction: -1 | 1) => void;
  /** Where the strip stands; it is `SEAM_HANDLE.h` tall. */
  style: CSSProperties;
  /** Which sides the strip's fingertip reach may grow past; by default down into the plate under the
   *  seam only, never up over the map above it. Null grows none. */
  reach?: Partial<ReachSides> | null;
  /** Which sides a finger's reach around the grip may grow past, for a strip whose own reach would
   *  cover what stands beside it (`reach: null`); none by default. */
  gripReach?: Partial<ReachSides>;
  /** The plate the grip is drawn on. */
  plate?: 'light' | 'dark';
  testId?: string;
  /** Its piece id where it stands alone in one arrangement of a re-arranging frame (`primitives/morph:useMorph`). */
  morph?: string;
  /** The fade it arrives on as it mounts, where it shows up once its seam has formed. */
  arrive?: MotionId;
  /** The Help topic What's this? opens for it. */
  helpTarget?: HelpTarget;
  /** Data attributes its owner marks it with, such as a tour target. */
  marks?: Readonly<Record<`data-${string}`, string>>;
}) {
  // A strip as wide as the window: it takes each box exactly, its grip too small to show the stretch.
  const marked = useMorph(morph ?? '', 'fill');
  // `travelled` turns true once the press passes its pointer's drag threshold, and stays so.
  const grab = useRef<{ id: number; y: number; travelled: boolean; dy: number; samples: Sample[] } | null>(null);
  // Whether something holds the seam: React hears only the press and the let-go, and a handle that
  // draws its own travel writes it to its element on each move.
  const [held, setHeld] = useState(false);
  const self = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotionConfig() === true;
  // Only its mount arrives; a change of motion setting later has nothing to fade.
  const arrival = useRef(arrive && !reduced ? arrive : null);
  useLayoutEffect(() => {
    const motion = arrival.current;
    if (motion) self.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: seconds(motion) * 1000, easing: easingCss(motion) });
  }, []);
  const travel = (dy: number | null) => {
    if (!follows && self.current) self.current.style.transform = dy === null ? '' : `translateY(${dy / zoom}px)`;
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    // A second finger landing on a held seam is not a grip: the first keeps it until it lifts.
    if (grab.current) return;
    const y = clientPoint(e).y;
    grab.current = { id: e.pointerId, y, travelled: false, dy: 0, samples: [{ t: e.timeStamp, y }] };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setHeld(true);
    onGrab?.();
  };
  /** Keeps the finger's readings of the last `SPEED_WINDOW_MS`. */
  const sample = (grip: NonNullable<typeof grab.current>, t: number, y: number) => {
    grip.samples.push({ t, y });
    while (grip.samples.length > 2 && t - grip.samples[0]!.t > SPEED_WINDOW_MS) grip.samples.shift();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const grip = grab.current;
    if (!grip || grip.id !== e.pointerId) return;
    const y = clientPoint(e).y;
    sample(grip, e.timeStamp, y);
    const dy = y - grip.y;
    // Within the drag threshold the seam stays put, so a jittering tap never shows a move it will not make.
    if (!grip.travelled && !travelledPast(0, dy, timingFor(e).dragThreshold)) return;
    grip.travelled = true;
    const kept = clamp(dy);
    grip.dy = kept;
    travel(kept);
    onDrag?.(kept);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const grip = grab.current;
    if (!grip || grip.id !== e.pointerId) return;
    grab.current = null;
    setHeld(false);
    travel(null);
    const y = clientPoint(e).y;
    sample(grip, e.timeStamp, y);
    const moved = y - grip.y;
    if (grip.travelled || travelledPast(0, moved, timingFor(e).dragThreshold)) {
      const dy = clamp(moved);
      if (dy !== 0) onRelease(dy, releaseSpeed(grip.samples, e.timeStamp));
    } else if (onTap) {
      swallowTapClick();
      onTap();
    }
    if (grip.travelled) onDrag?.(null);
  };
  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    const grip = grab.current;
    if (grip?.id !== e.pointerId) return;
    onCancel?.(grip.dy);
    if (grip.travelled) onDrag?.(null);
    grab.current = null;
    setHeld(false);
    travel(null);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    onStep(e.key === 'ArrowUp' ? -1 : 1);
  };

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuemin={value.min}
      aria-valuemax={value.max}
      aria-valuenow={value.now}
      ref={self}
      tabIndex={0}
      data-testid={testId}
      {...helpAttributes(helpTarget)}
      {...marks}
      {...(morph ? marked : {})}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={key}
      style={{
        ...style,
        height: SEAM_HANDLE.h, boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        touchAction: 'none',
        ...(held ? { borderTop: PANEL_EDGE } : null),
      }}
    >
      <span
        aria-hidden
        style={{ position: 'relative', width: SEAM_HANDLE.grip.w, height: SEAM_HANDLE.grip.h, borderRadius: radii.pill, background: GRIP_INK[plate] }}
      >
        {gripReach ? <TouchReach w={SEAM_HANDLE.grip.w} h={SEAM_HANDLE.grip.h} zoom={zoom} sides={gripReach} /> : null}
      </span>
      {reach ? <TouchReach h={SEAM_HANDLE.h} zoom={zoom} sides={reach} /> : null}
    </div>
  );
}
