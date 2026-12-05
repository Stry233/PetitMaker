/** Items `part` of `parts` takes when one corpus test is split across files that run side by side:
 *  every `parts`th item from `part - 1`, so the parts stay even as the corpus grows. */
export function shardOf<T>(items: readonly T[], part: number, parts: number): T[] {
  return items.filter((_, i) => i % parts === part - 1);
}
