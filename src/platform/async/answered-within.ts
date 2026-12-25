/** What work that went past its limit rejects with. */
export const UNANSWERED = Symbol('unanswered');

/** How long an answer already queued is given to arrive once the limit came due, in ms. */
const TURN_MS = 250;

/** `work`, rejected with `UNANSWERED` once it has gone `ms` without an answer; the work itself goes on,
 *  since nothing can take back a call already made. */
export function answeredWithin<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // A limit that comes due while the page itself was busy says nothing of the work: an answer that
    // arrived meanwhile is queued behind the timer, so it gets a further turn before the limit counts.
    let timer = setTimeout(() => { timer = setTimeout(() => reject(UNANSWERED), TURN_MS); }, ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}
