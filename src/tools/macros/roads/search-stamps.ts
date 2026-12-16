/** Whether a scratch pool that stamps its `Int32Array` marks with a count of searches has used its
 *  last stamp: the next would wrap in the array and match no entry, so the pool starts over with
 *  fresh arrays. */
export const stampsSpent = (gen: number): boolean => gen >= 0x7fffffff;
