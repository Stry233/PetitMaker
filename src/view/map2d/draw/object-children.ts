/**
 * The names an object wrapper's tagged children carry, so the parts that look for them (the
 * rotation tweens) find the child the object layer made.
 */
export const OBJECT_CHILD = {
  /** The turning art of a rotatable or footprint-turning item, which a rotation spins. */
  icon: '_icon',
} as const;

/** The child among `children` tagged `name`, if one is. */
export function taggedChild<T extends { name: string | null }>(children: readonly T[], name: string): T | undefined {
  return children.find((c) => c.name === name);
}
