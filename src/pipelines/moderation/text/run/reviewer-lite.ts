// The text check of the Lite build, which aliases this module for `reviewer.ts` and runs no workers: the
// same review on this thread, then, where the host's container checks text itself, that check on each
// text part under its field as the scene. The container's verdict is the last word; one that could not run,
// or did not answer within the review's time limit, leaves the text unchecked.
import type * as Workers from './reviewer';
import type { TextField } from '../policy';
import { abortError, throwIfAborted, withDeadline } from '../../../../platform/async/abort';
import { checkHostText } from '../../../../platform/host/host-bridge';
import { REVIEW_TIME_LIMIT_MS, ReviewTooLong, ReviewUnavailable, reviewOnThread, reviewTooLong } from './review-here';

export { REVIEW_MAX_CHARS, REVIEW_TIME_LIMIT_MS, ReviewTooLong, ReviewUnavailable } from './review-here';

/** No worker to lease here; callers keep one and release it as they would the worker's. */
export class ReviewWorkerLease {
  dispose(): void {}
}

type HostCheck = NonNullable<typeof checkHostText>;

/** The container's answer on `text`, which its SDK cannot cancel: given up on at once when `signal` aborts, and read
 *  as a check that could not run once `deadline`, the whole review's time limit, passes. */
function hostAnswer(check: HostCheck, text: string, scene: string, deadline: AbortSignal, signal: AbortSignal): ReturnType<HostCheck> {
  return new Promise((resolve, reject) => {
    const settle = (): void => deadline.removeEventListener('abort', giveUp);
    const giveUp = (): void => { settle(); if (signal.aborted) reject(abortError()); else resolve('unavailable'); };
    if (deadline.aborted) { giveUp(); return; }
    deadline.addEventListener('abort', giveUp, { once: true });
    check(text, scene).then((verdict) => { settle(); resolve(verdict); }, () => { settle(); resolve('unavailable'); });
  });
}

export const reviewText: typeof Workers.reviewText = async (parts, signal, progress) => {
  throwIfAborted(signal);
  if (!parts.length) return { allowed: true };
  if (reviewTooLong(parts)) throw new ReviewTooLong();
  // The limit covers the whole review, as the web worker's does.
  const deadline = withDeadline(REVIEW_TIME_LIMIT_MS, signal);
  try {
    const local = await reviewOnThread(parts, signal, progress);
    const hostCheck = checkHostText;
    if (!local.allowed || !hostCheck) return local;
    const refused: TextField[] = [];
    for (const part of parts) {
      const verdict = await hostAnswer(hostCheck, part.text, part.field, deadline.signal, signal);
      throwIfAborted(signal);
      if (verdict === 'too-long') throw new ReviewTooLong();
      if (verdict === 'unavailable') throw new ReviewUnavailable();
      if (verdict === 'rejected') refused.push(part.field);
    }
    return refused.length ? { allowed: false, reason: 'content', fields: refused } : { allowed: true };
  } finally {
    deadline.dispose();
  }
};
