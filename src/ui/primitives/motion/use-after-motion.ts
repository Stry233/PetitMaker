import { useEffect } from 'react';
import { seconds } from '../../design/motion';
import type { MotionId } from '../../design/motion/registry';
import { useEffectEvent } from '../render/use-effect-event';

/**
 * Runs `then(key)` once `motion` has run its length since `key` stood, and at once where `still`
 * (reduced motion, a picture, a change that does not glide); a null key or no motion waits for
 * nothing. A new key, motion or `still` starts the wait again, and unmounting cancels it. `slackMs`
 * waits that much past the motion's length.
 */
export function useAfterMotion<K>(
  key: K | null, motion: MotionId | undefined, still: boolean, then: (key: K) => void, slackMs = 0,
): void {
  const run = useEffectEvent(then);
  useEffect(() => {
    if (key === null || motion === undefined) return undefined;
    if (still) { run(key); return undefined; }
    const later = setTimeout(() => run(key), seconds(motion) * 1000 + slackMs);
    return () => clearTimeout(later);
  }, [key, motion, still, slackMs]);
}
