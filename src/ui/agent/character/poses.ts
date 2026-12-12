/**
 * Character choreography as Web Animations data for the nested flip, pose and body transform layers.
 * `poseForPhase` maps durable session phases; the one-shot `celebrating` is triggered by a job's end.
 * A standing surface supplies the rest: setup `keylean`, region marking `watching`.
 */
import type { SessionPhase } from '../../../agent/panel';
import type { BadgeId } from './badges';
import { CSS_CURVES } from '../../design/motion/curves';
import { timeline } from '../../design/motion/timeline';

export type PoseName =
  | 'idle' | 'thinking' | 'working' | 'asking' | 'celebrating'
  | 'paused' | 'trouble' | 'sleeping'
  | 'keylean' | 'pleased' | 'watching';

/** The three nested transform layers `Character.tsx` draws and `pose-engine.ts` animates. */
export type BodyPart = 'flip' | 'pose' | 'body';

/** A type alias, so a keyframe is assignable to the Web Animations `Keyframe`. */
type PoseKeyframe = {
  transform?: string;
  opacity?: number;
  offset?: number;
};

/** One WAAPI `.animate()` call: which part, when it starts (ms after the pose's own timers are
 *  armed, default 0), how long, on which curve. `puffAt` (seq only) fires the dust-puff effect
 *  that many ms after this track's own start. */
export interface PoseTrack {
  part: BodyPart;
  at?: number;
  dur: number;
  easing: string;
  keyframes: PoseKeyframe[];
  puffAt?: number;
  /** Additive, for a gesture over a standing loop on the same part: a replacing animation takes the
   *  loop's value off the element while it runs, which reads as a hitch at each end. */
  composite?: CompositeOperation;
}

export interface PoseTimer {
  every: number;
  jitter?: number;
  run: 'blink' | 'earflick';
}

export interface BadgeTick {
  every: number;
  rotateBy: number;
  dur: number;
  easing: string;
}

interface PoseSpec {
  /** The badge shown while this pose holds, or null for none. */
  badge: BadgeId | null;
  /** The pop-in curve the badge arrives on (default: the plain pop). */
  badgeCurve?: 'boing';
  /** Delay (ms) before the badge appears: a one-shot's badge lands mid-flight. */
  badgeAt?: number;
  /** Whether this pose holds the eyelids down for its whole duration (sleeping only). */
  lids: boolean;
  /** Plays once, `fill:'forwards'`, when the pose is entered. */
  enter?: PoseTrack[];
  /** A one-shot's ordered beats, each `fill:'forwards'`. */
  seq?: PoseTrack[];
  /** Plays with `iterations:Infinity` for as long as the pose holds. */
  loops?: PoseTrack[];
  /** Ambient micro-gestures (blink, ear-flick) armed on a jittered interval while the pose holds. */
  timers?: PoseTimer[];
  /** `working`'s spinning-refresh badge: rotates the badge's own spin layer on a fixed beat. */
  badgeTick?: BadgeTick;
  /** A one-shot pose: plays its `seq` once, then settles to `settleTo` at `settleAt` ms. */
  oneShot?: boolean;
  settleTo?: PoseName;
  settleAt?: number;
  /** The reduced-motion still frame: the `pose` part's resting transform, applied with no
   *  animation at all. */
  static: string;
  /** The reduced-motion still badge, where the pose's badge arrives late. */
  staticBadge?: BadgeId;
}

export const POSES: Record<PoseName, PoseSpec> = timeline({
  idle: {
    badge: null, lids: false,
    loops: [
      { part: 'body', dur: 3000, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'scaleY(1)' }, { transform: 'scaleY(1.015)', offset: .5 }, { transform: 'scaleY(1)' }] },
    ],
    timers: [
      { every: 6000, jitter: 1500, run: 'blink' },
      { every: 13000, jitter: 4000, run: 'earflick' },
    ],
    static: '',
  },
  thinking: {
    badge: 'idea', lids: false,
    enter: [
      { part: 'pose', dur: 460, easing: CSS_CURVES.snap, keyframes: [
        { transform: 'rotate(0deg)' }, { transform: 'rotate(-2.5deg)', offset: .22 }, { transform: 'rotate(6deg)' }] },
    ],
    loops: [
      { part: 'body', dur: 1200, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'rotate(-1.5deg)' }, { transform: 'rotate(1.5deg)', offset: .5 }, { transform: 'rotate(-1.5deg)' }] },
    ],
    timers: [{ every: 7000, jitter: 2000, run: 'blink' }],
    static: 'rotate(6deg)',
  },
  working: {
    badge: 'refresh', lids: false,
    loops: [
      { part: 'pose', dur: 420, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'translateY(3px) scale(1.05,.94)' },
        { transform: 'translateY(-2px) scale(.97,1.04)', offset: .45 },
        { transform: 'translateY(3px) scale(1.05,.94)' }] },
      { part: 'body', dur: 840, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'rotate(-1.6deg)' }, { transform: 'rotate(1.6deg)', offset: .5 }, { transform: 'rotate(-1.6deg)' }] },
    ],
    badgeTick: { every: 420, rotateBy: 90, dur: 150, easing: CSS_CURVES.snap },
    static: 'translateY(1px)',
  },
  asking: {
    badge: 'ask', badgeCurve: 'boing', lids: false,
    enter: [
      { part: 'flip', dur: 480, easing: CSS_CURVES.snap, keyframes: [
        { transform: 'scaleX(1)' }, { transform: 'scaleX(-1)', offset: .4 }, { transform: 'scaleX(1)' }] },
      { part: 'pose', at: 480, dur: 340, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'none' }, { transform: 'rotate(3.5deg) translateY(1px)' }] },
    ],
    loops: [
      { part: 'body', at: 820, dur: 2000, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'translateY(0)' }, { transform: 'translateY(1.5px) rotate(.8deg)', offset: .5 }, { transform: 'translateY(0)' }] },
    ],
    timers: [{ every: 5200, jitter: 1200, run: 'blink' }],
    static: 'rotate(3.5deg) translateY(1px)',
  },
  celebrating: {
    badge: 'spark', badgeAt: 390, lids: false, oneShot: true, settleTo: 'idle', settleAt: 1350,
    seq: [
      { part: 'pose', at: 0, dur: 150, easing: CSS_CURVES.gravity, keyframes: [
        { transform: 'none' }, { transform: 'translateY(3px) scale(1.1,.88)' }] },
      { part: 'pose', at: 150, dur: 240, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'translateY(3px) scale(1.1,.88)' }, { transform: 'translateY(-17px) scale(.9,1.12)' }] },
      { part: 'pose', at: 390, dur: 180, easing: CSS_CURVES.gravity, keyframes: [
        { transform: 'translateY(-17px) scale(.9,1.12)' }, { transform: 'translateY(2px) scale(1.12,.86)' }], puffAt: 170 },
      { part: 'pose', at: 570, dur: 200, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'translateY(2px) scale(1.12,.86)' }, { transform: 'translateY(-7px) scale(.96,1.05)' }] },
      { part: 'pose', at: 770, dur: 160, easing: CSS_CURVES.gravity, keyframes: [
        { transform: 'translateY(-7px) scale(.96,1.05)' }, { transform: 'translateY(1px) scale(1.06,.93)' }], puffAt: 150 },
      { part: 'pose', at: 930, dur: 300, easing: CSS_CURVES.snap, keyframes: [
        { transform: 'translateY(1px) scale(1.06,.93)' }, { transform: 'none' }] },
    ],
    static: '', staticBadge: 'spark',
  },
  paused: {
    badge: 'pause', lids: false,
    enter: [
      { part: 'pose', dur: 600, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'none' }, { transform: 'translateY(4px) rotate(-2.5deg) scaleY(.97)' }] },
    ],
    loops: [
      { part: 'body', at: 600, dur: 3400, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'scaleY(1)' }, { transform: 'scaleY(.982) translateY(1px)', offset: .38 },
        { transform: 'scaleY(.982) translateY(1px)', offset: .55 }, { transform: 'scaleY(1)' }] },
    ],
    timers: [{ every: 9000, jitter: 2500, run: 'blink' }],
    static: 'translateY(4px) rotate(-2.5deg) scaleY(.97)',
  },
  trouble: {
    badge: 'exclaim', lids: false,
    enter: [
      { part: 'pose', dur: 520, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'none' },
        { transform: 'translate(-9px,-5px) scale(.96,1.06)', offset: .25 },
        { transform: 'translate(-3px,0) scale(1.05,.95)', offset: .45 },
        { transform: 'translateX(-5px)', offset: .62 },
        { transform: 'translateX(-1px)', offset: .78 },
        { transform: 'translateX(-3px) rotate(-2deg)' }] },
    ],
    loops: [
      { part: 'body', at: 520, dur: 110, easing: CSS_CURVES.linear, keyframes: [
        { transform: 'translateX(-.6px)' }, { transform: 'translateX(.6px)', offset: .5 }, { transform: 'translateX(-.6px)' }] },
    ],
    static: 'translateX(-3px) rotate(-2deg)',
  },
  sleeping: {
    badge: 'zzz', lids: true,
    enter: [
      { part: 'pose', dur: 900, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'none' }, { transform: 'translateY(7px) rotate(-4deg) scaleY(.94)' }] },
    ],
    loops: [
      // The breath narrows 1% as it rises, so it reads as a chest and not as a vertical stretch.
      { part: 'body', at: 900, dur: 3600, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'scale(1,1)' }, { transform: 'scale(.99,1.045)', offset: .5 }, { transform: 'scale(1,1)' }] },
    ],
    static: 'translateY(7px) rotate(-4deg) scaleY(.94)',
  },
  // The lean toward the key field while a key is read; the provider row carries the verdict, so she wears no badge.
  keylean: {
    badge: null, lids: false,
    enter: [
      { part: 'pose', dur: 520, easing: CSS_CURVES.snap, keyframes: [
        { transform: 'none' }, { transform: 'rotate(-2.5deg)', offset: .22 }, { transform: 'rotate(9deg) translateY(1px)' }] },
    ],
    loops: [
      { part: 'body', at: 520, dur: 2600, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'scaleY(1)' }, { transform: 'scaleY(1.012)', offset: .5 }, { transform: 'scaleY(1)' }] },
    ],
    timers: [{ every: 5200, jitter: 1400, run: 'blink' }],
    static: 'rotate(9deg) translateY(1px)',
  },
  // A holding pose with no `settleTo`: the spark stays lit for as long as the pose is worn.
  pleased: {
    badge: 'spark', badgeAt: 300, badgeCurve: 'boing', lids: false,
    enter: [
      { part: 'pose', at: 0, dur: 140, easing: CSS_CURVES.gravity, keyframes: [
        { transform: 'none' }, { transform: 'translateY(3px) scale(1.08,.9)' }] },
      { part: 'pose', at: 140, dur: 220, easing: CSS_CURVES.toss, keyframes: [
        { transform: 'translateY(3px) scale(1.08,.9)' }, { transform: 'translateY(-12px) scale(.94,1.08)' }] },
      { part: 'pose', at: 360, dur: 260, easing: CSS_CURVES.snap, keyframes: [
        { transform: 'translateY(-12px) scale(.94,1.08)' }, { transform: 'translateY(-2px)' }] },
    ],
    loops: [
      { part: 'body', at: 620, dur: 2400, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'scaleY(1)' }, { transform: 'scaleY(1.02)', offset: .5 }, { transform: 'scaleY(1)' }] },
    ],
    static: 'translateY(-2px)', staticBadge: 'spark',
  },
  // The mirror of `keylean`: she turns from the panel toward the map while a region is marked on it.
  watching: {
    badge: null, lids: false,
    enter: [
      { part: 'pose', dur: 520, easing: CSS_CURVES.snap, keyframes: [
        { transform: 'none' }, { transform: 'rotate(2deg)', offset: .22 }, { transform: 'rotate(-8deg) translateX(-2px)' }] },
    ],
    loops: [
      { part: 'body', at: 520, dur: 2600, easing: CSS_CURVES.swing, keyframes: [
        { transform: 'scaleY(1)' }, { transform: 'scaleY(1.012)', offset: .5 }, { transform: 'scaleY(1)' }] },
    ],
    timers: [{ every: 5200, jitter: 1400, run: 'blink' }],
    static: 'rotate(-8deg) translateX(-2px)',
  },
});

/**
 * The wake beat as the key screen lands: it starts from the sleeping still and lands on the overshoot
 * curve. It has no fill and runs outside the pose machine, so a newer pose on the same part takes over.
 */
export const WAKE_BEAT: PoseTrack = timeline({
  part: 'pose', dur: 620, easing: CSS_CURVES.snap, keyframes: [
    { transform: 'translateY(7px) rotate(-4deg) scaleY(.94)' },
    { transform: 'translateY(-3px) rotate(1deg) scaleY(1.03)', offset: .62 },
    { transform: 'none' },
  ],
});

/** Her acknowledgement when pressed: one springy squash in place, additive over the breath on the same part. */
export const PRESS_SQUASH: PoseTrack = timeline({
  part: 'body', dur: 320, easing: CSS_CURVES.linear, composite: 'add', keyframes: [
    { transform: 'scale(1,1)', offset: 0 },
    { transform: 'scale(1.12,.86)', offset: .3 },
    { transform: 'scale(.95,1.06)', offset: .62 },
    { transform: 'scale(1,1)', offset: 1 },
  ],
});

/** Ambient one-shot gestures on a jittered interval, composited additively so the breath loop on the same part never stutters. */
export const MICRO: Record<'earflick', PoseTrack> = timeline({
  earflick: { part: 'body', dur: 120, easing: CSS_CURVES.toss, composite: 'add', keyframes: [
    { transform: 'rotate(0deg)' }, { transform: 'rotate(2deg)', offset: .5 }, { transform: 'rotate(0deg)' }] },
});

/** The badge's own beats, in ms: the old one shrinking away, the gap before the new one, and the ask
 *  badge's boing, a heavier landing than the ordinary pop (`panel.badge.pop`). */
export const BADGE_BEATS = timeline({ swapOut: 110, swapGap: 60, boing: 420 });

/**
 * How long a pose is worn before another may land, in ms. The phase moves several times a second
 * inside a turn; a pose asked for inside this window waits, and the newest lands when it closes. It
 * exceeds the longest entrance (`thinking`, 460ms).
 */
export const POSE_DWELL = 520;

/** The three dust puffs under her feet as a jump lands, in ms: one puff's length, the gap between
 *  them, and when each leaves the layer, past its end so its last frame is painted. */
export const PUFF = timeline({ dur: 340, stagger: 20, clearAfter: 460 });

/** The phase's pose. A disconnected session sleeps whatever the phase. */
function poseForPhase(phase: SessionPhase, opts: { connected: boolean }): PoseName {
  if (!opts.connected) return 'sleeping';
  switch (phase) {
    case 'idle': return 'idle';
    case 'thinking': case 'streaming': return 'thinking';
    case 'executing': return 'working';
    case 'gated': return 'asking';
    case 'incident': case 'failed': return 'trouble';
    case 'retrying': case 'stopped': return 'paused';
    case 'capped': case 'ended': return 'idle';
    default: {
      // A new SessionPhase member fails to compile here until it is mapped above.
      const _exhaustive: never = phase;
      return _exhaustive;
    }
  }
}

/** The pose she wears: a celebration outranks the standing surface's pose, which outranks the session phase. */
export function characterPose(o: {
  celebrate: PoseName | undefined; surface: PoseName | null; phase: SessionPhase; connected: boolean;
}): PoseName {
  return o.celebrate ?? o.surface ?? poseForPhase(o.phase, { connected: o.connected });
}
