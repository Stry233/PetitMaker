/**
 * A value that is at hand or still on its way: a store that finishes on the calling thread (the one
 * slot) answers the first, one that waits on a database the second, and a caller that must finish on
 * the thread where it can handles both.
 */

/** `next` over `value` now where it is at hand, else once it arrives. */
export function after<T, R>(value: T | Promise<T>, next: (value: T) => R | Promise<R>): R | Promise<R> {
  return value instanceof Promise ? value.then(next) : next(value);
}
