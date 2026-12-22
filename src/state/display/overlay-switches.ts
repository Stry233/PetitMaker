/*
 * A map overlay as a setting: a master switch and one switch per tag. The rules between them are pure
 * so the store, the command and the window all follow the same ones:
 *   - turning a tag on turns the master on;
 *   - turning the master off leaves every tag as it is;
 *   - turning the last tag off turns the master off;
 *   - turning the master on while no tag is on turns every tag on, else it shows the tags that are on.
 */
export interface Overlay<T extends string> {
  readonly on: boolean;
  readonly tags: Readonly<Record<T, boolean>>;
}

export function overlaySwitches<T extends string>(all: readonly T[]) {
  const every = Object.fromEntries(all.map((t) => [t, true])) as Record<T, boolean>;
  /** The first start: the overlay off, every tag on. */
  const initial: Overlay<T> = { on: false, tags: every };
  const anyTag = (tags: Overlay<T>['tags']): boolean => all.some((t) => tags[t]);
  return {
    initial,
    withMaster(o: Overlay<T>, on: boolean): Overlay<T> {
      if (!on) return { ...o, on: false };
      if (anyTag(o.tags)) return { ...o, on: true };
      return { on: true, tags: every };
    },
    withTag(o: Overlay<T>, tag: T, on: boolean): Overlay<T> {
      const tags = { ...o.tags, [tag]: on };
      return { on: on ? true : o.on && anyTag(tags), tags };
    },
    /** A stored record as an overlay, or null where it is not one. */
    parse(data: unknown): Overlay<T> | null {
      if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
      const d = data as Record<string, unknown>;
      const stored = d.tags !== null && typeof d.tags === 'object' ? d.tags as Record<string, unknown> : {};
      const tags = Object.fromEntries(all.map((t) => [t, typeof stored[t] === 'boolean' ? stored[t] : true])) as Record<T, boolean>;
      // A stored "on" with no tag on cannot be: the rules turn the master off with the last tag.
      return { on: d.on === true && anyTag(tags), tags };
    },
  };
}
