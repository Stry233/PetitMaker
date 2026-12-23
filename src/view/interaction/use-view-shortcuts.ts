import { useCallback, useEffect, type RefObject } from 'react';
import type { ActiveView } from '../../tools/pointer/runtime';
import { getActiveView } from '../active-view';
import { anyOverlayOpen } from '../../platform/channels/overlay-state';
import { isCommandHeld } from '../../state/keymap/held';
import { bindingIndex, effectiveCombo, type Overrides } from '../../state/keymap/resolve';
import { heldToken, normalizeCombo, splitCombo } from '../../platform/input/combo';
import { useKeybinds } from '../../state/keymap/store';
import { ALIASES, type CommandId } from '../../state/keymap/registry';
import { walksMap } from '../../state/display/scene-view';
import { useEditorStore } from '../../state/store';
import { setTeleportHeld, setWalkKeys } from './walk-intent';
import { isTextEntry } from '../../platform/input/text-entry';
import { eventKeyToken } from '../../platform/input/key-token';

type Dir = 'up' | 'down' | 'left' | 'right';
/** Each held-pan command and the direction it walks; the reverse lookup derives from it. */
const PAN_CMD: Record<Dir, string> = {
  up: 'camera.pan_up', down: 'camera.pan_down', left: 'camera.pan_left', right: 'camera.pan_right',
};
const PAN_DIR: ReadonlyMap<string, Dir> = new Map(Object.entries(PAN_CMD).map(([dir, cmd]) => [cmd, dir as Dir]));

/** key token → pan direction. Arrow keys come from the registry `ALIASES` (the single source — no
 *  hardcoded arrow list, so the keyboard page and this loop can't disagree); WASD (or any rebound pan
 *  key) comes from the pan commands' effective bindings. Arrows pan by default but the user can
 *  Override one by binding a non-pan command to it — then it stops panning. The key is the combo's
 *  last segment identifies the key; Ctrl and Alt must match the assigned chord. Shift remains
 *  available to slow a bare movement key. */
interface PanBinding { dir: Dir; ctrl: boolean; alt: boolean; shift: boolean }
function panKeyMap(overrides: Overrides): Map<string, PanBinding> {
  const idx = bindingIndex(overrides);
  const m = new Map<string, PanBinding>();
  for (const a of ALIASES) {
    const dir = PAN_DIR.get(a.commandId);
    if (!dir) continue;
    const tok = heldToken(normalizeCombo(a.combo));
    const bound = idx.get(tok);
    if (!bound || PAN_DIR.has(bound)) m.set(tok, { dir, ctrl: false, alt: false, shift: false }); // free, or itself a pan binding
  }
  // WASD (and any rebound pan keys) — added last so they set the authoritative direction.
  for (const dir of Object.keys(PAN_CMD) as Dir[]) {
    const combo = effectiveCombo(overrides, PAN_CMD[dir]);
    if (combo) {
      const { ctrl, alt, shift } = splitCombo(combo);
      m.set(heldToken(combo), { dir, ctrl, alt, shift });
    }
  }
  return m;
}

/** Screen px per millisecond a held pan key walks: 8 px a frame at 60 Hz. */
const PAN_SPEED = 8 / (1000 / 60);
/** The step a hold's first frame takes, and the longest step a stalled frame may take, in ms. */
const FIRST_STEP_MS = 1000 / 60;
const MAX_STEP_MS = 100;

/** Tap a pan key twice inside this and the second press is a run, held for as long as it is down —
 *  the double-tap-to-sprint every game uses. Long enough to be reachable, short enough that two
 *  deliberate nudges do not become one sprint. */
const DOUBLE_TAP_MS = 260;
/** Speed multipliers. Sprint is what a double tap buys; creep is the precision modifier. */
export const RUN_FACTOR = 2.6;
export const CREEP_FACTOR = 0.3;

/**
 * The speed a held pan runs at, given what the hand is doing.
 *
 * Creep wins over run: the modifier is a deliberate act taken during the sprint, so it has to be
 * able to take it back — otherwise a double tap locks the camera fast until every key is released.
 */
function panFactor(running: boolean, creeping: boolean): number {
  if (creeping) return CREEP_FACTOR;
  return running ? RUN_FACTOR : 1;
}

/** What a surface's held keys do besides panning, heard by the one rule its pan keys follow: not
 *  from a field being typed into, and not while the surface's keys rest (`enabled`). */
interface HeldKeys {
  /** The way the pan keys point, as shares to the right and forward (-1, 0 or 1 each), and the
   *  factor a held pan runs at now (`panFactor`), whenever either changes. */
  heading?(right: number, forward: number, factor: number): void;
  /** Held commands by id: each hears its key go down and come up. */
  commands?: Readonly<Partial<Record<CommandId, (down: boolean) => void>>>;
}

/** key token → held command, by each command's effective binding. */
function heldKeyMap(overrides: Overrides, commands: HeldKeys['commands']): Map<string, (down: boolean) => void> {
  const m = new Map<string, (down: boolean) => void>();
  for (const [id, hear] of Object.entries(commands ?? {})) {
    const combo = effectiveCombo(overrides, id);
    if (combo && hear) m.set(heldToken(combo), hear);
  }
  return m;
}

/**
 * Held pan keys walk a camera at a speed in pixels per millisecond, so the frame rate does not
 * change how far a hold travels. The rAF loop runs only while a key is held and stops one frame
 * after the last release; keys are ignored while an input, textarea or select is focused. The key
 * map is read live from the keybind store (the pan commands plus the arrows unless claimed), and
 * every keyboard-panning surface goes through here so a rebind reaches all of them; what else a
 * surface holds a key for (`held`) is heard here too, under the same rule.
 *
 * Double-tap a direction to run while it stays down; hold the constrain modifier (Shift) to creep.
 * Not Ctrl, since Ctrl+W closes the tab in Chromium and a page cannot intercept it.
 */
export function useHeldPan(pan: (dx: number, dy: number) => void, enabled: () => boolean, held?: HeldKeys) {
  useEffect(() => {
    let map = panKeyMap(useKeybinds.getState().overrides);
    let others = heldKeyMap(useKeybinds.getState().overrides, held?.commands);
    const unsub = useKeybinds.subscribe((s) => { map = panKeyMap(s.overrides); others = heldKeyMap(s.overrides, held?.commands); });
    const keysDown = new Set<string>();
    const othersDown = new Set<string>();
    /** Keys currently held as a run, and when each was last released, for the double-tap test. */
    const running = new Set<string>();
    const lastUp = new Map<string, number>();
    /** One factor for the whole step, not per key: a diagonal held with one key sprinting and
     *  one not would otherwise curve away from the diagonal. */
    const factor = (): number => panFactor(running.size > 0, isCommandHeld('tool.constrain'));
    /** Tells the way the keys held now point, and the factor they run at. */
    const point = (): void => {
      if (!held?.heading) return;
      let right = 0, forward = 0;
      for (const key of keysDown) {
        const dir = map.get(key)?.dir;
        if (dir === 'up') forward += 1;
        else if (dir === 'down') forward -= 1;
        else if (dir === 'left') right -= 1;
        else if (dir === 'right') right += 1;
      }
      held.heading(Math.sign(right), Math.sign(forward), factor());
    };
    let frame = 0;
    /** The previous frame's timestamp; null on a hold's first frame. */
    let lastFrame: number | null = null;
    const tick = (now: number) => {
      const elapsed = lastFrame === null ? FIRST_STEP_MS : Math.min(MAX_STEP_MS, Math.max(0, now - lastFrame));
      lastFrame = now;
      if (keysDown.size > 0) {
        const speed = PAN_SPEED * elapsed * factor();
        // The slow key goes down and comes up with no pan key's event, so a held way hears it here.
        point();
        let dx = 0;
        let dy = 0;
        for (const key of keysDown) {
          const dir = map.get(key)?.dir;
          if (dir === 'up') dy -= speed;
          else if (dir === 'down') dy += speed;
          else if (dir === 'left') dx -= speed;
          else if (dir === 'right') dx += speed;
        }
        if (dx !== 0 || dy !== 0) pan(dx, dy);
      }
      frame = keysDown.size > 0 ? requestAnimationFrame(tick) : 0;
      if (frame === 0) lastFrame = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!enabled()) return;
      // Modifier changes can invalidate a key already held, without a second keydown for that key.
      for (const down of keysDown) {
        const binding = map.get(down);
        if (binding && (binding.ctrl !== (e.ctrlKey || e.metaKey) || binding.alt !== e.altKey || (binding.shift && !e.shiftKey))) {
          keysDown.delete(down); running.delete(down);
          point();
        }
      }
      const key = eventKeyToken(e);
      const other = others.get(key);
      if (!map.has(key) && !other) return;
      if (isTextEntry(e.target)) return;
      if (other && !othersDown.has(key)) {
        othersDown.add(key);
        other(true);
      }
      const binding = map.get(key);
      if (!binding || binding.ctrl !== (e.ctrlKey || e.metaKey) || binding.alt !== e.altKey || (binding.shift && !e.shiftKey)) return;
      // Auto-repeat is the same press held down, not a second tap.
      if (!e.repeat && !keysDown.has(key)) {
        const since = performance.now() - (lastUp.get(key) ?? -Infinity);
        if (since <= DOUBLE_TAP_MS) running.add(key);
      }
      keysDown.add(key);
      point();
      if (frame === 0) frame = requestAnimationFrame(tick);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const key = eventKeyToken(e);
      if (othersDown.delete(key)) others.get(key)?.(false);
      // A rejected chord must not count as the first tap of a later sprint.
      if (keysDown.delete(key)) lastUp.set(key, performance.now());
      running.delete(key);
      point();
    };
    const letGo = () => {
      for (const key of othersDown) others.get(key)?.(false);
      othersDown.clear();
      keysDown.clear(); running.clear(); lastUp.clear();
      point();
    };
    const onBlur = letGo;

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      unsub();
      cancelAnimationFrame(frame);
      letGo();
    };
  }, [pan, enabled, held]);
}

/** What the editor's held keys ask of a walking view of the 3D map (`walk-intent.ts`): the pan
 *  keys point the walk at the pace a held pan runs at, and the teleport key aims. */
const WALK_KEYS: HeldKeys = { heading: setWalkKeys, commands: { 'view.teleport': setTeleportHeld } };

/** The editor's held pan: through the active view's camera, else the camera of the view in
 *  `fallbackRef`; suppressed while a modal owns the foreground (the map behind it is a blurred
 *  backdrop, and the keys belong to the popup). In a walking view of the 3D map the same keys
 *  walk the character instead, running and creeping by the pan's own rule. */
export function useWasdPan(fallbackRef: RefObject<{ asEditorView(): ActiveView } | null>) {
  const pan = useCallback((dx: number, dy: number) => {
    if (walksMap(useEditorStore.getState().sceneView)) return;
    (getActiveView() ?? fallbackRef.current?.asEditorView())?.camera.pan(dx, dy);
  }, [fallbackRef]);
  useHeldPan(pan, notOverlaid, WALK_KEYS);
}

const notOverlaid = () => !anyOverlayOpen();
