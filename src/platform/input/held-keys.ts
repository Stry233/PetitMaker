/*
 * The keys held down right now, tracked by one window keydown/keyup listener pair so a key pressed
 * or released mid-drag is reflected without threading it through every pointer call. Readers ask
 * by binding token (`isKeyHeld('shift')`, `isKeyHeld('x')`); which command a key serves is the
 * keymap's business, not this module's.
 */
import { createSignal } from '../../core/base/signal';
import { comboFromEvent } from './combo';
import { eventKeyToken } from './key-token';

let shiftHeld = false;
let ctrlHeld = false;
let altHeld = false;
let spaceHeld = false;
/** The binding token of each physical key held, by `KeyboardEvent.code` (by token where the event
 *  names no code): a key's release reports the code it went down with, while its `key` may have
 *  changed since (Shift let go first turns '!' back into '1'). */
const heldTokens = new Map<string, string>();
/** The combo each held key's press spelled, by the same physical key; a modifier's own press spells
 *  none. A repeat is the same press, so a modifier that joins or leaves a held key changes nothing. */
const heldPresses = new Map<string, string>();
/** The tokens of the modifier keys themselves, which macOS still releases with their own keyup. */
const MODIFIER_TOKENS = new Set(['shift', 'control', 'alt', 'meta']);
const changed = createSignal();
let uninstall: (() => void) | null = null;

/** Notified after every key press, release or window blur that the tracker records (key repeats
 *  excluded). Readers compare their own answer before and after. */
export function onHeldKeysChange(fn: () => void): () => void {
  return changed.subscribe(fn);
}

function clearAll(): void {
  shiftHeld = false; ctrlHeld = false; altHeld = false; spaceHeld = false; heldTokens.clear(); heldPresses.clear();
}

/** Install the window listeners once (idempotent, browser-only). */
export function installKeyTracking(): void {
  if (uninstall || typeof window === 'undefined') return;
  const sync = (e: KeyboardEvent) => {
    shiftHeld = e.shiftKey;
    // Cmd counts as Ctrl, matching the shortcut engine's reading of every `ctrl+*` binding: on
    // macOS Ctrl+click is the secondary click and opens context menus.
    ctrlHeld = e.ctrlKey || e.metaKey;
    altHeld = e.altKey;
    if (e.code === 'Space') spaceHeld = e.type === 'keydown';
    const tok = eventKeyToken(e);
    const physical = e.code || tok;
    if (e.type === 'keydown') {
      const press = e.repeat && heldTokens.has(physical) ? null : comboFromEvent(e);
      if (press) heldPresses.set(physical, press);
      heldTokens.set(physical, tok);
    } else {
      heldTokens.delete(physical);
      heldPresses.delete(physical);
    }
    // macOS sends no keyup for a key released while Cmd is down, so letting Cmd go lets them go too.
    if (e.type === 'keyup' && tok === 'meta') {
      for (const [code, held] of heldTokens) if (!MODIFIER_TOKENS.has(held)) { heldTokens.delete(code); heldPresses.delete(code); }
    }
    if (!e.repeat) changed.emit();
  };
  // A window blur can swallow the keyup (alt-tab), so blur releases everything: a modifier stuck on
  // would silently change what every later click means.
  const blur = () => { clearAll(); changed.emit(); };
  window.addEventListener('keydown', sync, { passive: true });
  window.addEventListener('keyup', sync, { passive: true });
  window.addEventListener('blur', blur, { passive: true });
  uninstall = () => {
    window.removeEventListener('keydown', sync);
    window.removeEventListener('keyup', sync);
    window.removeEventListener('blur', blur);
  };
}

/** Whether the key a binding token names is held. A modifier token reads the modifier's own flag
 *  (Cmd counts as Ctrl), since a modifier's keydown reports its name ('control', 'meta'), never
 *  the binding's token; any other key reads the held-token set. The empty token is never held. */
export function isKeyHeld(token: string): boolean {
  switch (token) {
    case 'shift': return shiftHeld;
    case 'ctrl': case 'control': case 'meta': case 'cmd': return ctrlHeld;
    case 'alt': case 'option': return altHeld;
    case 'space': return spaceHeld;
    default:
      for (const held of heldTokens.values()) if (held === token) return true;
      return false;
  }
}

/** The combo the press of the held key `token` names spelled (`combo.ts:comboFromEvent`); null for
 *  a key not held and for a modifier, whose own press spells none. */
export function heldPress(token: string): string | null {
  for (const [code, held] of heldTokens) if (held === token) return heldPresses.get(code) ?? null;
  return null;
}

/** Whether any key, a modifier included, is held. */
export function anyKeyHeld(): boolean {
  return shiftHeld || ctrlHeld || altHeld || spaceHeld || heldTokens.size > 0;
}
