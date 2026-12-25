/** A value storage answered before the call returned, as the one slot answers: a test over the slot
 *  reads it at once, and fails where the answer would only come later. */
export function atOnce<T>(value: T | Promise<T>): T {
  if (value instanceof Promise) throw new Error('storage did not answer before the call returned');
  return value;
}
