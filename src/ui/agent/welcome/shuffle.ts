/* Which members of a list stand in its rows, and how a turn exchanges some of them. Pure: the
   randomness comes in as `random`, a source of numbers in [0, 1). */

/** One of `items`, by `random`. */
function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(random() * items.length))]!;
}

/**
 * The ids that stand in `count` rows. The first `lead` of `members` come first, in their order; the
 * rows after them keep what `shown` already holds of the rest, and the rows still free are drawn from
 * the members not yet standing. No member stands twice.
 */
export function deal(shown: readonly string[], members: readonly string[], lead: number, count: number, random: () => number): string[] {
  const out = members.slice(0, lead).slice(0, count);
  const rest = members.slice(lead);
  for (const id of shown) if (out.length < count && rest.includes(id) && !out.includes(id)) out.push(id);
  let free = rest.filter((id) => !out.includes(id));
  while (out.length < count && free.length > 0) {
    const id = pick(free, random);
    out.push(id);
    free = free.filter((other) => other !== id);
  }
  return out;
}

/**
 * `shown` after one turn: `swaps` of its rows, none of them `kept`, each give their place to a
 * member that stands in no row. With no member waiting the rows stay as they are.
 */
export function exchange(shown: readonly string[], members: readonly string[], swaps: number, kept: string | null, random: () => number): string[] {
  const out = shown.slice();
  let waiting = members.filter((id) => !shown.includes(id));
  let open = out.map((_, slot) => slot).filter((slot) => out[slot] !== kept);
  for (let n = 0; n < swaps && waiting.length > 0 && open.length > 0; n++) {
    const slot = pick(open, random);
    const id = pick(waiting, random);
    out[slot] = id;
    open = open.filter((other) => other !== slot);
    waiting = waiting.filter((other) => other !== id);
  }
  return out;
}

/** A repeatable source of draws from `seed`. */
function seededDraws(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** The rows as one seed deals them and `turns` turns of `swaps` leave them: what a picture of the
 *  list at a given moment shows, the same on every run. */
export function dealtMoment(members: readonly string[], lead: number, count: number, swaps: number, moment: { seed: number; turns: number }): string[] {
  const random = seededDraws(moment.seed);
  let shown = deal([], members, lead, count, random);
  for (let turn = 0; turn < moment.turns; turn++) shown = exchange(shown, members, swaps, null, random);
  return shown;
}
