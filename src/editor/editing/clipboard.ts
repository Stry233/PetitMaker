/*
 * Copy, cut and paste of objects, and of a placed blueprint selected whole with its terrain, on the
 * live editor (EDIT-53 to EDIT-63, BLUE-07): the store's copy, the system clipboard and the other tabs
 * of this browser, and the toasts each verb raises.
 *
 * Three places hold a copy. The store's `clipboard` is the page's own and works with no clipboard
 * permission at all. The system clipboard gets the copy as text (`io/clipboard/payload.ts`) on the
 * browser's own `copy` event when a key copied, or through `navigator.clipboard.writeText` from a
 * button, and gives it back on the `paste` event, which needs no permission prompt; so Ctrl+V in
 * another tab, window or browser places it. Tabs of this browser on this site also hear each copy
 * on a broadcast channel, so their menus offer Paste at once.
 */
import { useEditorStore } from '../../state/store';
import { regionOnScreen } from '../../state/editing/region';
import { selectedObjectIds } from '../../state/selection/selection';
import { copyAllowed, pasteOffered, type Arrangement } from '../../state/selection/clipboard';
import { activeToolOf, armedItemOf, armedMacroOf, holdsSelection } from '../../state/editing/edit-mode';
import { cellAtPoint } from '../../core/grid/pointer';
import { PLACEMENT_GRID } from '../../core/game/profile';
import type { MacroCoord } from '../../core/model/types';
import { pasteAt as pasteArrangementAt, pasteKeyAim, type PasteAim, type PasteDoor } from '../../tools/objects';
import { selectedGroup } from '../../state/selection/placed-groups';
import { decodeArrangement, encodeArrangement } from '../../io/clipboard/payload';
import { getActiveView } from '../../view/active-view';
import { translate } from '../../i18n/context';
import { copyNotices, pasteNotices, type CopyNotice } from '../../i18n/terms/copy-notices';
import { showToast } from '../../platform/channels/toast-bus';
import { SUPPORTS_CLIPBOARD } from '../../platform/build/edition';
import { copyText } from '../../platform/device/clipboard';
import { isTextEntry } from '../../platform/input/text-entry';
import { anyOverlayOpen } from '../../platform/channels/overlay-state';
import { host } from '../host/host';
import { copyOfSelection } from '../operations/selection-verbs';
import { currentEditor } from '../live/context';
import { deleteSelection } from './group-edit';
import { pasteGroupCopy, selectPlacement } from './blueprint';

const store = () => useEditorStore.getState();
const say = (notices: readonly CopyNotice[]): void => { for (const n of notices) showToast(n.text, n.tone); };

/** The channel the tabs of this site share copies on. */
const CHANNEL = 'petitmaker.clipboard';
let channel: BroadcastChannel | null = null;

/** Text a key's copy waits to hand the browser's `copy` event; written by `writeText` if no event
 *  takes it (a copy rebound to another key). */
let owedText: string | null = null;
/** A paste key was pressed: its `paste` event may yet bring a copy from the system clipboard, else
 *  the page's own copy is pasted. */
let pasteOwed = false;

/** Whether the page holds selected text, which a copy key copies instead of objects. */
function textSelected(): boolean {
  const sel = typeof window === 'undefined' ? null : window.getSelection?.();
  return !!sel && !sel.isCollapsed && sel.toString().length > 0;
}

/** Hands `text` to the system clipboard: through the key's own `copy` event when `fromKey`, else
 *  through the asynchronous clipboard, whose refusal leaves the page's copy standing. An edition
 *  without clipboard support installs no bridge, so it has no channel, and `copyText` writes nothing. */
function writeSystem(text: string, fromKey: boolean): void {
  channel?.postMessage(text);
  const write = (): void => { void copyText(text); };
  if (!fromKey) { write(); return; }
  owedText = text;
  setTimeout(() => { if (owedText === text) { owedText = null; write(); } }, 0);
}

/**
 * Copies the selection into the page's copy and the system clipboard and says what it took: a
 * placed blueprint selected whole with its terrain (BLUE-07), else the selected objects. Returns
 * whether anything was copied. `fromKey` names a copy key, whose own `copy` event carries the text.
 */
export function copySelection(fromKey = false): boolean {
  const s = store();
  if (!s.gridState || !copyAllowed(s)) return false;
  const group = selectedGroup(s);
  const taken = copyOfSelection(s.gridState, s.selection, group);
  if (taken.arrangement === null && taken.leftOut === 0) return false;
  if (taken.arrangement) {
    s.setClipboard(taken.arrangement);
    writeSystem(encodeArrangement(taken.arrangement), fromKey);
  }
  say(copyNotices(translate, { copied: taken.arrangement?.members.length ?? 0, leftOut: taken.leftOut, blueprint: !!group }));
  return taken.arrangement !== null;
}

/** The copy key: the selection, unless the page holds selected text, which the browser copies. */
export function copyKey(): void {
  if (textSelected()) return;
  copySelection(true);
}

/** The cut key: copies the selection, then deletes it as Delete does, locked members kept (EDIT-61);
 *  a placed blueprint selected whole is taken back whole. */
export function cutKey(): void {
  if (textSelected()) return;
  const s = store();
  const ids = selectedObjectIds(s.selection);
  if ((ids.length === 0 && !selectedGroup(s)) || !copySelection(true)) return;
  deleteSelection(translate, ids);
}

/** The paste key: the system clipboard's copy when its `paste` event brings one, else the page's. */
export function pasteKey(): void {
  pasteOwed = true;
  setTimeout(() => { if (pasteOwed) { pasteOwed = false; pasteFromKey(); } }, 0);
}

/** The placement cell under screen point (x, y) on the view showing, or null without one. */
export function cellAtScreen(x: number, y: number): MacroCoord | null {
  const view = getActiveView();
  return view ? cellAtPoint(view.projection.screenToPoint(x, y), PLACEMENT_GRID) : null;
}

/** Where the paste key aims (`pasteKeyAim`), on the live map. */
function keyAim(a: Arrangement): PasteAim | null {
  const s = store();
  const template = s.gridState?.template;
  return template ? pasteKeyAim(a, { pickedCell: s.pickedCell, region: regionOnScreen(s), template }) : null;
}

/** The paste key's body: one copy where `keyAim` aims, or a word that nothing is copied. */
function pasteFromKey(): void {
  const s = store();
  if (!copyAllowed(s)) return;
  if (!s.clipboard) { showToast(translate('paste.empty'), 'info'); return; }
  const aim = keyAim(s.clipboard);
  if (aim) pasteAt(aim);
}

/** Places one copy with its top-left on `cell`, as the map menu's Paste does (EDIT-56). */
export function pasteAtCell(cell: MacroCoord): void {
  pasteAt({ kind: 'cell', cell });
}

/**
 * Places one copy where `aim` asks or nearby (EDIT-57), says what it came to, and selects what it
 * placed with the same objects it merged into, so the copy can be moved, turned, deleted or copied on at once; a placed blueprint copied
 * whole lands as a placement of its blueprint (`blueprint/groups.ts:pasteGroupCopy`). An armed item
 * or planting is put down, as a Ctrl selection puts it down, and a brush gives way to the Hand tool.
 */
function pasteAt(aim: PasteAim): void {
  const ed = currentEditor();
  const s = store();
  if (!ed || !s.clipboard || !pasteOffered(s)) return;
  let select: () => void;
  if (s.clipboard.group) {
    const laid = pasteGroupCopy(s.clipboard, aim);
    if (!laid?.group) return;
    select = () => selectPlacement(laid);
  } else {
    const { executor } = ed;
    const door: PasteDoor = {
      state: ed.state, registry: executor.getRegistry(),
      execute: (cmd) => executor.execute(cmd), beginStroke: () => executor.beginStroke(),
    };
    const outcome = pasteArrangementAt(door, s.clipboard, aim, (obj) => host.feedback.plop(obj.id));
    say(pasteNotices(translate, outcome));
    const copy = [...outcome.placed, ...outcome.merged];
    if (copy.length === 0) return;
    select = () => store().setSelection(copy.map((id) => ({ kind: 'object', id }) as const), { record: false });
  }
  const now = store();
  if (armedItemOf(now) || armedMacroOf(now) || !holdsSelection(activeToolOf(now))) now.setEditMode({ arm: { kind: 'none' } });
  select();
}

/** Takes a copy another tab or the system clipboard brought in as the page's own, saying, when
 *  `announce`, why it could not or what it left out. */
function adopt(text: string, announce: boolean): Arrangement | null {
  const read = decodeArrangement(text);
  if (read.kind === 'future' && announce) showToast(translate('paste.future'), 'warning');
  if (read.kind === 'too-large' && announce) showToast(translate('paste.too_large'), 'warning');
  if (read.kind !== 'ok') return null;
  if (announce) say(pasteNotices(translate, { nearby: false, noRoom: false, capped: 0, unknown: read.unknown }));
  if (read.arrangement) store().setClipboard(read.arrangement);
  return read.arrangement;
}

/** The browser's `copy` and `cut` events after a key copied objects: they carry the copy's text. */
function onCopy(e: ClipboardEvent): void {
  if (owedText === null || isTextEntry(e.target) || !e.clipboardData) return;
  e.clipboardData.setData('text/plain', owedText);
  e.preventDefault();
  owedText = null;
}

/** The browser's `paste` event: a copy from the system clipboard is taken and pasted; any other text
 *  is left to the page, and a text field keeps its own paste. */
function onPaste(e: ClipboardEvent): void {
  if (!pasteOwed || isTextEntry(e.target) || anyOverlayOpen()) return;
  const text = e.clipboardData?.getData('text/plain') ?? '';
  const read = decodeArrangement(text);
  if (read.kind === 'not-a-copy' || read.kind === 'malformed') return;
  e.preventDefault();
  pasteOwed = false;
  if (adopt(text, true)) pasteFromKey();
}

/** Installs the clipboard's page listeners and the tabs' channel; returns the stop. */
export function installClipboardBridge(): () => void {
  if (!SUPPORTS_CLIPBOARD || typeof document === 'undefined') return () => {};
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCopy);
  document.addEventListener('paste', onPaste);
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e: MessageEvent<unknown>) => { if (typeof e.data === 'string') adopt(e.data, false); };
  }
  return () => {
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCopy);
    document.removeEventListener('paste', onPaste);
    channel?.close();
    channel = null;
  };
}
