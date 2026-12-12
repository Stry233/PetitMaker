/*
 * The sleeper's beat sheet on the keyless welcome: a scripted timeline whose beats are meaningful
 * only against each other. Each move is composited onto the sleeping pose, whose own fill holds the
 * slump, so none replaces it. Ambient: reduced motion drops them all.
 */
import type { Garnish } from '../character/intent';
import { CSS_CURVES } from '../../design/motion/curves';
import { timeline } from '../../design/motion/timeline';

export const SLEEP = timeline({
  /** One cycle: a twitch at `twitch`, and every `resettleEvery` cycles a resettle at `resettle`. */
  cycle: 3800,
  twitch: 650,
  resettle: 2050,
  resettleEvery: 2,
  twitchFrames: {
    part: 'body', dur: 220, easing: CSS_CURVES.toss, composite: 'add',
    keyframes: [
      { transform: 'rotate(0deg)' },
      { transform: 'rotate(2.8deg)', offset: 0.4 },
      { transform: 'rotate(-1.2deg)', offset: 0.7 },
      { transform: 'rotate(0deg)' },
    ],
  } satisfies Garnish,
  /** A shift, a sink and a settle back, which keep a long sleep from reading as a still image. */
  resettleFrames: {
    part: 'pose', dur: 950, easing: CSS_CURVES.swing, composite: 'add',
    keyframes: [
      { transform: 'none' },
      { transform: 'translateY(1.5px) rotate(-1deg) scaleY(.99)', offset: 0.3 },
      { transform: 'translateY(2.5px) rotate(-1.8deg) scale(1.03,.96)', offset: 0.6 },
      { transform: 'none' },
    ],
  } satisfies Garnish,
  /** The stir a pointer passing over the sample rows raises. */
  stirFrames: {
    part: 'pose', dur: 620, easing: CSS_CURVES.swing, composite: 'add',
    keyframes: [
      { transform: 'none' },
      { transform: 'translateY(-2px) rotate(1.2deg)', offset: 0.4 },
      { transform: 'none' },
    ],
  } satisfies Garnish,
} as const);
