/*
 * The one rule of what giving a command a key does to the commands around it, asked by the keymap
 * store before it writes and by a surface that says what a rebind did. A key another command holds
 * is exchanged: the holder takes the key the command had in the toolbar in front. Where the command
 * had none there, the holder is left without a key. The keymap stays a plain map of command to key,
 * so an exchange is stored as the two rebinds it is.
 */
import { normalizeCombo } from '../../platform/input/combo';
import { META_BY_ID, UI_ZOOM_IDS, comboBindable } from './registry';
import { bindingIndex, effectiveCombo, uiZoomVariantCombos, type Overrides } from './resolve';
import { CONTEXT_FREE_TOOLBAR, TOOLBAR_CONTEXTS, type ToolbarContext } from './toolbar';

/** A rebind refused: a key the browser or the system takes (`registry.ts:UNBINDABLE_KEYS`), or a
 *  shifted twin of a live UI-zoom binding (`resolve.ts:uiZoomVariantCombos`), which the zoom listener
 *  would answer alongside it; no reason for an unknown command or a combo that names no key. */
interface RebindRefusal { ok: false; reason?: 'reserved-combo' | 'unbindable-key' }

/** What a rebind does to the other commands. */
interface RebindEffect {
  ok: true;
  /** The command that held the key and took the one this command had. */
  exchanged?: string;
  /** Every command left without a key, a holder of the taken key first. */
  unbound: string[];
}

export type RebindResult = RebindRefusal | RebindEffect;
/** A rebind before it is written: its effect with the keymap it makes, or its refusal. */
export type RebindPlan = RebindRefusal | (RebindEffect & { overrides: Overrides });

/** `overrides` with `id` on the normalized `combo`: no entry where that is its shipped key in `context`. */
function withKey(overrides: Overrides, id: string, combo: string, context: ToolbarContext): Overrides {
  const next = { ...overrides };
  const shipped = effectiveCombo({}, id, context);
  if (shipped && normalizeCombo(shipped) === combo) delete next[id];
  else next[id] = combo;
  return next;
}

/** The commands other than `id` that stand, under `holders`, on a key `placed` gives `id` in some
 *  toolbar, `context`'s first. An entry of `id` applies in every toolbar that has the command. */
function holdersOf(holders: Overrides, placed: Overrides, id: string, context: ToolbarContext): string[] {
  const own = id in placed ? { [id]: placed[id]! } : {};
  const found: string[] = [];
  for (const scope of [context, ...TOOLBAR_CONTEXTS.filter((other) => other !== context)]) {
    const target = effectiveCombo(own, id, scope);
    const holder = target ? bindingIndex(holders, scope).get(normalizeCombo(target)) : undefined;
    if (holder && holder !== id && !found.includes(holder)) found.push(holder);
  }
  return found;
}

/** What giving `id` the key `combo` in `context` (by default `CONTEXT_FREE_TOOLBAR`) makes of
 *  `overrides`. Every command on that key in some toolbar gives it up; the first of them, the one in
 *  `context` where there is one, takes the key `id` had in `context`, as a rebind of its own, unless
 *  `id` had none, that key is one the holder may not sit on, or taking it would take a key from `id`. */
export function rebindPlan(overrides: Overrides, id: string, combo: string, context: ToolbarContext = CONTEXT_FREE_TOOLBAR): RebindPlan {
  const key = normalizeCombo(combo);
  if (!META_BY_ID.has(id) || !key) return { ok: false };
  if (!comboBindable(key)) return { ok: false, reason: 'unbindable-key' };
  // A zoom command may sit on its own twin (moving the pair around is what a rebind of it means);
  // anything else landing there would fire together with the zoom.
  if (!UI_ZOOM_IDS.includes(id) && uiZoomVariantCombos(overrides).has(key)) return { ok: false, reason: 'reserved-combo' };

  const taken = withKey(overrides, id, key, context);
  const losers = holdersOf(overrides, taken, id, context);
  for (const loser of losers) taken[loser] = null;

  const had = effectiveCombo(overrides, id, context);
  const partner = losers[0];
  if (had && partner) {
    const given = normalizeCombo(had);
    const swapped = withKey(taken, partner, given, context);
    const pushed = holdersOf(taken, swapped, partner, context);
    const allowed = comboBindable(given) && (UI_ZOOM_IDS.includes(partner) || !uiZoomVariantCombos(taken).has(given));
    if (allowed && !pushed.includes(id)) {
      for (const other of pushed) swapped[other] = null;
      return { ok: true, overrides: swapped, exchanged: partner, unbound: [...losers.slice(1), ...pushed] };
    }
  }
  return { ok: true, overrides: taken, unbound: losers };
}

/** What returning `id` to its shipped key in `context` makes of `overrides`: a rebind to that key,
 *  by `rebindPlan`'s rule, or no key for a command shipped without one. */
export function restorePlan(overrides: Overrides, id: string, context: ToolbarContext = CONTEXT_FREE_TOOLBAR): RebindPlan {
  if (!META_BY_ID.has(id)) return { ok: false };
  const shipped = effectiveCombo({}, id, context);
  return shipped ? rebindPlan(overrides, id, shipped, context) : { ok: true, overrides: { ...overrides, [id]: null }, unbound: [] };
}
