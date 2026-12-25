/*
 * The held commands: keymap rows a key serves while it is down rather than on a press. Each one's
 * key is the last segment of its effective combo, read live from the keymap store, so a rebind or
 * an unbind (no key: never held) takes effect at once on every reader. A touch latch in the editor
 * store holds a command the same way, for a hand with no key to hold.
 */
import { comboFromEvent, heldToken } from '../../platform/input/combo';
import { heldPress, isKeyHeld, onHeldKeysChange } from '../../platform/input/held-keys';
import { eventKeyToken } from '../../platform/input/key-token';
import { aliasIndex, bindingIndex, commandOnCombo, effectiveCombo, reverseCombos, type Overrides } from './resolve';
import { META_BY_ID, type CommandId } from './registry';
import { useKeybinds } from './store';
import { toolbarContextOf, type ToolbarContext } from './toolbar';
import { useEditorStore, type EditorStore } from '../store';

/** Constrain snaps shape drags straight, square or round; multi-select turns a click into a
 *  membership toggle and a drag into a rubber band; break-handle turns a curve anchor's two
 *  direction sides apart; pan-drag turns a left drag into a camera pan in any tool mode. */
const HELD_IDS = ['tool.constrain', 'selection.multi', 'tool.break_handle', 'camera.pan_drag'] as const satisfies readonly CommandId[];
type HeldCommandId = typeof HELD_IDS[number];

let memo: { overrides: Overrides; tokens: Map<HeldCommandId, string> } | null = null;

/** The key each held command waits on under the current overrides, '' for an unbound one. Read on
 *  every pointer move and pan frame, so it is computed once per overrides object. */
function heldKeys(): Map<HeldCommandId, string> {
  const overrides = useKeybinds.getState().overrides;
  if (memo?.overrides !== overrides) {
    const tokens = new Map<HeldCommandId, string>();
    for (const held of HELD_IDS) {
      const combo = effectiveCombo(overrides, held);
      tokens.set(held, combo ? heldToken(combo) : '');
    }
    memo = { overrides, tokens };
  }
  return memo.tokens;
}

function heldKeyOf(id: HeldCommandId): string {
  return heldKeys().get(id) ?? '';
}

/** A modifier's own keydown names the key ('control', 'meta'), a binding the modifier ('ctrl'). */
const MODIFIER_KEY_TOKEN: Record<string, string> = { control: 'ctrl', meta: 'ctrl', cmd: 'ctrl', option: 'alt' };

/** Whether `event`'s key is one a held command waits on, so the press belongs to that command and
 *  not to whatever control has the focus. A keydown a browser's autofill sends names no key. */
export function isHeldCommandKey(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'code'>): boolean {
  if (typeof event.key !== 'string') return false;
  const typed = eventKeyToken(event);
  const token = MODIFIER_KEY_TOKEN[typed] ?? typed;
  for (const key of heldKeys().values()) if (key !== '' && (MODIFIER_KEY_TOKEN[key] ?? key) === token) return true;
  return false;
}

const ALIASES_BY_COMBO = aliasIndex();
let pressMemo: { overrides: Overrides; toolbar: ToolbarContext; index: Map<string, string>; ways: Set<string> } | null = null;

/** Whether a press spelling `combo` runs a command in the toolbar in front: one bound to it or
 *  given it by a fixed alias, a held command aside, or a cycle whose way back it is. Asked on a held
 *  key's every pointer move, so the bindings are read once per overrides object and toolbar. */
function pressIndex(): NonNullable<typeof pressMemo> {
  const overrides = useKeybinds.getState().overrides;
  const toolbar = toolbarContextOf(useEditorStore.getState());
  if (pressMemo?.overrides !== overrides || pressMemo.toolbar !== toolbar) {
    const index = bindingIndex(overrides, toolbar);
    pressMemo = { overrides, toolbar, index, ways: new Set(reverseCombos(overrides, toolbar, index).values()) };
  }
  return pressMemo;
}

function runsCommand(combo: string): boolean {
  const memo = pressIndex();
  const id = commandOnCombo(combo, memo.index, ALIASES_BY_COMBO);
  return id ? !META_BY_ID.get(id)?.continuous : memo.ways.has(combo);
}

/** Whether `combo` is a held command's own key, as a pan key the player moved onto a chord is. */
function holdsOwnCommand(combo: string): boolean {
  const id = commandOnCombo(combo, pressIndex().index, ALIASES_BY_COMBO);
  return id !== undefined && id !== null && META_BY_ID.get(id)?.continuous === true;
}

/** The one rule of every key held for an action: its press holds the action only where the combo
 *  it spelled runs no command, so a shortcut that ends on a held key is that command's alone. A
 *  modifier pressed alone spells no combo and holds. */
const holds = (combo: string | null): boolean => combo === null || !runsCommand(combo);

/** Whether the keydown `event` starts what its key is held for (`holds`); its repeats follow it. */
function pressHolds(event: KeyboardEvent): boolean {
  return holds(comboFromEvent(event));
}

/** Whether the keydown `event` starts a key that moves the view (the pan keys, the teleport key):
 *  as `pressHolds`, and with Ctrl, Cmd or Alt down only where that chord is the key's own binding,
 *  so a chord the browser or the system owns moves nothing. Shift, the slow key, moves as `holds` says. */
export function pressMoves(event: KeyboardEvent): boolean {
  if (!pressHolds(event)) return false;
  if (!event.ctrlKey && !event.metaKey && !event.altKey) return true;
  const combo = comboFromEvent(event);
  return combo !== null && holdsOwnCommand(combo);
}

/** The held commands a touch latch holds, by the store flag that holds each. */
const LATCHES: Partial<Record<HeldCommandId, (s: EditorStore) => boolean>> = {
  'selection.multi': (s) => s.multiSelectLatched,
};

export function isCommandHeld(id: HeldCommandId): boolean {
  const key = heldKeyOf(id);
  return (isKeyHeld(key) && holds(heldPress(key))) || (LATCHES[id]?.(useEditorStore.getState()) ?? false);
}

/**
 * Subscribe to `id` going down or up, by key, by a rebind that moves it or by its latch. Returns an
 * unsubscribe.
 *
 * A key press runs with no pointer event beside it, so a reader that only recomputes on pointer
 * move would see the new state one mouse move late; the pointer machine and the cursor re-sample
 * on this instead.
 */
export function onCommandHeldChange(id: HeldCommandId, fn: () => void): () => void {
  let last = isCommandHeld(id);
  const check = (): void => {
    const now = isCommandHeld(id);
    if (now === last) return;
    last = now;
    fn();
  };
  const offKeys = onHeldKeysChange(check);
  const offKeymap = useKeybinds.subscribe(check);
  const offLatch = LATCHES[id] ? useEditorStore.subscribe(check) : () => {};
  return () => { offKeys(); offKeymap(); offLatch(); };
}
