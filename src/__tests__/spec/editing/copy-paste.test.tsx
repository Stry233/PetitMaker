// @vitest-environment jsdom
/**
 * Copying and pasting objects as a person does: the keys through the commands they run, the map's
 * own pointer machine over a mounted canvas for where the pointer rests and the Ctrl+drag copy, the
 * map's menu through its Paste, and the toasts a person reads. The map is a spec world the editor
 * store holds; a cell is ten screen pixels.
 */
import { describe, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, screen as page, fireEvent } from '@testing-library/react';
import { SelectionCard } from '../../../ui/chrome/on-map/selection/SelectionCard';
import { I18nProvider } from '../../../i18n/context';
import { useRef } from 'react';
import { spec } from '../../_support/spec';
import { world, rect, TerrainType, type SpecWorld } from '../_world';
import { placeItem, plateau } from './_editing';
import { usePointerInteraction } from '../../../view/interaction/use-pointer-interaction';
import { registerToolManager, setActiveView } from '../../../view/active-view';
import { __resetCursorController } from '../../../view/interaction/cursor-controller';
import type { ActiveView, ToolOverlay } from '../../../tools/pointer/runtime';
import { ToolManager } from '../../../tools/pointer/manager';
import { editorToolWiring } from '../../../editor/session/tool-wiring';
import { COMMAND_BY_ID, type CommandContext } from '../../../editor/commands/commands';
import { installClipboardBridge, pasteAtCell } from '../../../editor/editing/clipboard';
import { runCommand } from '../../../editor/commands/run';
import { installSelectionViewSync } from '../../../view/shared/overlay/selection-view-sync';
import { encodeArrangement } from '../../../io/clipboard/payload';
import { translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { armedItemOf } from '../../../state/editing/edit-mode';
import { selectedObjectIds } from '../../../state/selection/selection';
import type { SelectionMarks } from '../../../state/selection/selection-marks';
import { ToolType } from '../../../state/editing/vocabulary';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { armedEditMode, resetStore, setStoreState } from '../../_support/store';
import { headlessViewVerbs } from '../../_support/tool-manager';
import { objectRect, surfaceElevationAt } from '../../../state/objects/object-geometry';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import type { Rect } from '../../../core/grid/rect';
import type { PlanetSession } from '../../../state/slices/planet-session';

const ROSE = 'flower-rose';
const DAISY = 'flower-daisy';
const ROAD = 'path-overgrown-dirt';
const CABIN = 'building-forest-cabin';
const RAMP = 'ramp-park-steps';
const SIDEBOARD = 'furniture-afternoon-faceted-sideboard';
const noop = (): void => {};
/** The boxes among the selection marks the overlay was last set to: each one's rect on the grid it
 *  lies on. An object's own mark is its body's, which a view draws from the object. */
let marks: { rect: Rect; grid: string }[] = [];
const overlay = new Proxy({} as ToolOverlay, {
  get: (_, name) => {
    if (name === 'setSelectionMarks') {
      return (set: SelectionMarks) => { marks = set.marks.flatMap((mark) => (mark.kind === 'box' ? [{ rect: mark.rect, grid: mark.grid }] : [])); };
    }
    return noop;
  },
});
const view = {
  projection: {
    screenToPoint: (sx: number, sy: number) => ({ x: sx / 10, y: sy / 10 }),
    cellToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10, scale: 10 }),
  },
  overlay, camera: { pan: noop, zoomStep: noop, zoomBy: noop }, ...headlessViewVerbs(),
} as unknown as ActiveView;

function Canvas() {
  const ref = useRef<HTMLDivElement>(null);
  usePointerInteraction(ref);
  return <div ref={ref} data-testid="canvas" />;
}

let canvas: HTMLElement;
let unsync: (() => void) | null = null;
let toasts: string[] = [];
let stopToasts: (() => void) | null = null;
let stopBridge: (() => void) | null = null;
const mouse = (type: string, init: MouseEventInit) => new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
const screen = (c: MacroCoord) => ({ clientX: c.x * 10 + 5, clientY: c.y * 10 + 5 });
function press(from: MacroCoord, ...path: MacroCoord[]): void {
  canvas.dispatchEvent(mouse('pointerdown', { button: 0, buttons: 1, ...screen(from) }));
  for (const c of path) window.dispatchEvent(mouse('pointermove', { buttons: 1, ...screen(c) }));
  window.dispatchEvent(mouse('pointerup', { button: 0, buttons: 0, ...screen(path[path.length - 1] ?? from) }));
}
/** A mouse resting over cell `c` of the map. */
const hover = (c: MacroCoord) => canvas.dispatchEvent(mouse('pointermove', { buttons: 0, ...screen(c) }));
/** The browser's `paste` event carrying `text` from the system clipboard. */
function pasteEvent(text: string): void {
  const e = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: (type: string) => (type === 'text/plain' ? text : '') } });
  document.body.dispatchEvent(e);
}
function holdCtrl(held: boolean): void {
  window.dispatchEvent(new KeyboardEvent(held ? 'keydown' : 'keyup', { ctrlKey: held, key: 'Control' }));
}
const key = (id: string) => COMMAND_BY_ID.get(id)!.run({ toggleMenu: noop } as unknown as CommandContext);
/** The paste key runs its body on the next turn, after the browser's own paste event. */
async function pasteKey(): Promise<void> {
  key('selection.paste');
  await new Promise((r) => setTimeout(r, 0));
}
const s = () => useEditorStore.getState();
const selected = () => selectedObjectIds(s().selection);
const select = (...objects: PlacedObject[]) => s().setSelection(objects.map((o) => ({ kind: 'object', id: o.id })));
const objectsOf = (w: SpecWorld, id: string) => [...w.state.objects.values()].filter((o) => o.catalogId === id);
const at = (w: SpecWorld, c: MacroCoord) => [...w.state.objects.values()].filter((o) => o.position.x === c.x && o.position.y === c.y);
/** The objects placed after the map held `before`, in placement order sorted along the row. */
const added = (w: SpecWorld, before: number) => [...w.state.objects.values()].slice(before)
  .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
/** The cells a group of objects covers, as one rectangle. */
function outline(objects: readonly PlacedObject[]): Rect {
  const rs = objects.map((o) => objectRect(o));
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Whether `b` shares an edge with `a`, or overlaps it. */
const touches = (a: Rect, b: Rect) => overlaps({ x: a.x - 1, y: a.y, w: a.w + 2, h: a.h }, b) || overlaps({ x: a.x, y: a.y - 1, w: a.w, h: a.h + 2 }, b);

/** Open `w` in the editor with the Hand tool up, the live tool manager over it. */
function open(w: SpecWorld): void {
  setStoreState({ gridState: w.state, commandExecutor: w.sandbox.executor, selection: [], ...armedEditMode({ tool: ToolType.Hand }) });
  const manager = new ToolManager(view, w.sandbox.executor, w.state, editorToolWiring());
  registerToolManager(manager);
  unsync?.();
  unsync = useEditorStore.subscribe(() => manager.syncArming());
}

/** An "abab" row of flowers on open ground, opened in the editor. */
function row(): { w: SpecWorld; at: MacroCoord; flowers: PlacedObject[] } {
  const w = world();
  const origin = w.openGround(16, 10);
  const flowers = [ROSE, DAISY, ROSE, DAISY].map((id, i) => placeItem(w, id, { x: origin.x + i, y: origin.y })!);
  open(w);
  return { w, at: origin, flowers };
}

beforeEach(() => {
  resetStore();
  marks = [];
  __resetCursorController();
  setActiveView(view);
  canvas = render(<Canvas />).getByTestId('canvas');
  toasts = [];
  stopToasts = setToastPresenter((text) => { toasts.push(text); });
});

afterEach(() => {
  unsync?.();
  unsync = null;
  stopToasts?.();
  stopBridge?.();
  stopBridge = null;
  holdCtrl(false);
  cleanup();
  setActiveView(null);
  registerToolManager(null);
  __resetCursorController();
});

describe('copying objects', () => {
  spec('EDIT-53', 'Copy takes the selection with its arrangement, changes nothing and says how many it took', () => {
    const { w, flowers } = row();
    select(...flowers);
    const before = w.fingerprint();
    key('selection.copy');
    expect(w.fingerprint()).toBe(before);
    expect(selected()).toEqual(flowers.map((f) => f.id));
    const copy = s().clipboard!;
    expect(copy.members.map((m) => [m.catalogId, m.x, m.y, m.rise])).toEqual([[ROSE, 0, 0, 0], [DAISY, 1, 0, 0], [ROSE, 2, 0, 0], [DAISY, 3, 0, 0]]);
    expect(toasts).toEqual(['4 objects copied']);
  });

  spec('EDIT-53', 'roads are copied with the objects on them; the terrain under them is not, and a landmark stays', () => {
    const w = world();
    const origin = w.openGround(12, 8);
    const road = w.object(w.place(ROAD, origin.x, origin.y).id!)!;
    const rose = placeItem(w, ROSE, { x: origin.x + 1, y: origin.y })!;
    open(w);
    const landmark = [...w.state.objects.values()].find((o) => o.locked)!;
    select(road, rose, landmark);
    key('selection.copy');
    expect(s().clipboard!.members.map((m) => m.catalogId).sort()).toEqual([ROAD, ROSE].sort());
    expect(toasts).toEqual(['2 objects copied', '1 object comes with this planet and was not copied']);
  });
});

describe('pasting at a picked block', () => {
  spec('EDIT-54', 'a click on open ground picks that cell, marked, and Ctrl+V puts the copy\'s top-left on it, selected', async () => {
    const { w, at: origin, flowers } = row();
    const stopSync = installSelectionViewSync();
    try {
      select(...flowers);
      key('selection.copy');
      const block = { x: origin.x + 3, y: origin.y + 5 };
      press(block);
      expect(selected(), 'the pick selects nothing').toEqual([]);
      expect(marks, 'the picked block is marked').toEqual([{ rect: { x: block.x, y: block.y, w: 1, h: 1 }, grid: 'object' }]);
      hover({ x: origin.x + 9, y: origin.y + 1 });
      const before = w.state.objects.size;
      await pasteKey();
      expect([0, 1, 2, 3].map((i) => at(w, { x: block.x + i, y: block.y }).map((o) => o.catalogId)))
        .toEqual([[ROSE], [DAISY], [ROSE], [DAISY]]);
      expect(selected().sort(), 'the copy is the selection').toEqual(added(w, before).map((o) => o.id).sort());
      expect(s().pickedCell, 'the paste\'s selection replaces the pick').toBeNull();
      expect(marks, 'the pick mark is gone').not.toContainEqual({ rect: { x: block.x, y: block.y, w: 1, h: 1 }, grid: 'object' });
      expect(toasts.filter((t) => t.includes('nearby'))).toEqual([]);
    } finally { stopSync(); }
  });

  spec('EDIT-57', 'where the copy does not fit at the picked block, it goes whole to the nearest place from it and the toast says so', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    toasts = [];
    // Four wide from one cell left of the original row, the copy would cover its first three
    // flowers, each under a different flower.
    const block = { x: origin.x - 1, y: origin.y };
    press(block);
    expect(s().pickedCell).toEqual(block);
    const before = w.state.objects.size;
    await pasteKey();
    const copy = added(w, before);
    expect(copy, 'the copy is placed whole').toHaveLength(4);
    const box = outline(copy);
    expect(overlaps(box, outline(flowers)), 'the copy covers nothing').toBe(false);
    expect(Math.hypot(box.x - block.x, box.y - block.y), 'within a few cells of the picked block').toBeLessThanOrEqual(3);
    expect(toasts).toEqual(['There was no room here, so the copy was placed nearby']);
  });

  spec('EDIT-54', 'Escape clears the picked block and its mark, and Ctrl+V then lays the copy beside the original', async () => {
    const { w, at: origin, flowers } = row();
    const stopSync = installSelectionViewSync();
    try {
      select(...flowers);
      key('selection.copy');
      const block = { x: origin.x + 8, y: origin.y + 8 };
      press(block);
      expect(s().pickedCell).toEqual(block);
      key('selection.deselect');
      expect(s().pickedCell).toBeNull();
      expect(marks).toEqual([]);
      const before = w.state.objects.size;
      await pasteKey();
      const copy = added(w, before);
      expect(at(w, block)).toEqual([]);
      expect(touches(outline(copy), outline(flowers)), 'the copy stands against the original').toBe(true);
    } finally { stopSync(); }
  });

  spec('EDIT-54', 'picking a block is no undo step, and selecting objects or arming a tool drops it', () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    press({ x: origin.x + 6, y: origin.y + 4 });
    expect(selected(), 'the click on open ground clears the selection').toEqual([]);
    press({ x: origin.x + 7, y: origin.y + 5 });
    expect(s().pickedCell).toEqual({ x: origin.x + 7, y: origin.y + 5 });
    // The one step is the click that cleared the objects; the second pick added none.
    w.undo();
    expect(selected(), 'undo gives back the objects').toEqual(flowers.map((f) => f.id));
    expect(s().pickedCell, 'and no pick').toBeNull();
    press({ x: origin.x + 7, y: origin.y + 5 });
    press(flowers[0]!.position);
    expect(s().pickedCell, 'selecting an object drops the pick').toBeNull();
    press({ x: origin.x + 7, y: origin.y + 5 });
    s().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
    expect(s().pickedCell, 'arming a tool drops the pick').toBeNull();
  });

  spec('EDIT-25', 'a click on a mountain selects its cell with its card, and Ctrl+V puts the copy\'s top-left on the object cell under the click, on that layer', async () => {
    const { w, at: origin, flowers } = row();
    plateau(w, { x: origin.x + 6, y: origin.y + 3 }, 8, 6, 2);
    const stopSync = installSelectionViewSync();
    try {
      render(<I18nProvider><SelectionCard /></I18nProvider>);
      select(...flowers);
      key('selection.copy');
      // Late in object cell `block`, nearer the next half-cell point: the terrain cell holding that
      // point is one further right and down.
      const block = { x: origin.x + 8, y: origin.y + 4 };
      const click = { clientX: (block.x + 0.8) * 10, clientY: (block.y + 0.8) * 10 };
      act(() => {
        canvas.dispatchEvent(mouse('pointerdown', { button: 0, buttons: 1, ...click }));
        window.dispatchEvent(mouse('pointerup', { button: 0, buttons: 0, ...click }));
      });
      const cell = { x: block.x + 1, y: block.y + 1 };
      expect(s().selection).toEqual([{ kind: 'terrain', ...cell }]);
      expect(page.getByTestId('selection-card'), 'the mountain cell\'s card').toBeTruthy();
      expect(marks, 'one outline, the selected cell\'s').toEqual([{ rect: { ...cell, w: 1, h: 1 }, grid: 'terrain' }]);
      const before = w.state.objects.size;
      await act(pasteKey);
      const copy = added(w, before);
      expect(copy.map((o) => [o.catalogId, o.position.x - block.x, o.position.y - block.y, o.elevation]))
        .toEqual([[ROSE, 0, 0, 2], [DAISY, 1, 0, 2], [ROSE, 2, 0, 2], [DAISY, 3, 0, 2]]);
      expect(toasts.filter((t) => t.includes('nearby'))).toEqual([]);
      // Delete on the card lowers the mountain cell it names at once.
      act(() => press({ x: cell.x, y: cell.y + 2 }));
      const [lowered] = s().selection;
      expect(lowered?.kind).toBe('terrain');
      if (lowered?.kind !== 'terrain') return;
      // The card for the pasted copy may still be leaving; the live one is last.
      act(() => { fireEvent.click(page.getAllByTestId('handle-delete').at(-1)!); });
      expect(w.state.cells[lowered.y]![lowered.x]!.terrain?.elevation).toBe(1);
    } finally { stopSync(); }
  });
});

describe('pasting', () => {
  spec('EDIT-54', 'with no region, Ctrl+V places one copy at once on the open ground nearest the original, selected, as one undo step, wherever the pointer rests', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    const far = { x: origin.x + 9, y: origin.y + 7 };
    hover(far);
    const before = w.state.objects.size;
    await pasteKey();
    const copy = added(w, before);
    expect(copy.map((o) => o.catalogId)).toEqual([ROSE, DAISY, ROSE, DAISY]);
    expect(at(w, far), 'the pointer plays no part').toEqual([]);
    expect(touches(outline(copy), outline(flowers)), 'the copy stands against the original').toBe(true);
    expect(selected().sort(), 'the copy is the selection').toEqual(copy.map((o) => o.id).sort());
    expect(armedItemOf(s()), 'nothing is armed').toBeNull();
    expect(toasts.filter((t) => t.includes('nearby')), 'nearest is what was asked for').toEqual([]);
    w.undo();
    expect(w.state.objects.size, 'one undo takes back the copy').toBe(before);
  });

  spec('EDIT-54', 'repeated Ctrl+V lays copies beside the original and beside one another, never on top', async () => {
    const { w, flowers } = row();
    select(...flowers);
    key('selection.copy');
    const groups: Rect[] = [outline(flowers)];
    for (let n = 0; n < 4; n++) {
      const before = w.state.objects.size;
      await pasteKey();
      const copy = added(w, before);
      expect(copy, `copy ${n + 1} is placed whole`).toHaveLength(4);
      const box = outline(copy);
      expect(groups.some((g) => overlaps(g, box)), `copy ${n + 1} covers nothing placed before`).toBe(false);
      expect(groups.some((g) => touches(g, box)), `copy ${n + 1} stands against the group`).toBe(true);
      groups.push(box);
    }
  });

  spec('EDIT-54', 'a cut pasted back with Ctrl+V returns to the place it was cut from', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.cut');
    hover({ x: origin.x + 6, y: origin.y + 5 });
    await pasteKey();
    expect([0, 1, 2, 3].map((i) => at(w, { x: origin.x + i, y: origin.y }).map((o) => o.catalogId)))
      .toEqual([[ROSE], [DAISY], [ROSE], [DAISY]]);
  });

  spec('EDIT-54', 'with a region painted, Ctrl+V places the copy inside it at its first top-left that fits, wherever the pointer rests', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    hover(origin);
    // An L of a region: its top row is too short for the row of four, its second row holds it.
    // Generate's scope shows, and guides a paste, in Generate mode.
    s().setEditMode({ mode: 'generate' });
    s().setRegion([...rect({ x: origin.x + 2, y: origin.y + 5 }, 2, 1), ...rect({ x: origin.x + 1, y: origin.y + 6 }, 6, 2)], 'generator');
    await pasteKey();
    expect([0, 1, 2, 3].map((i) => at(w, { x: origin.x + 1 + i, y: origin.y + 6 }).map((o) => o.catalogId)))
      .toEqual([[ROSE], [DAISY], [ROSE], [DAISY]]);
  });

  spec('EDIT-54', "Ctrl+V reads only a region on screen: Generate's scope in Generate mode, the assistant's while its panel is open, never a frame left behind", async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    const inside = rect({ x: origin.x + 1, y: origin.y + 6 }, 6, 2);
    const landsInside = (copy: readonly PlacedObject[]) => copy.some((o) => inside.some((c) => c.x === o.position.x && c.y === o.position.y));
    for (const owner of ['agent', 'blueprint', 'generator'] as const) {
      s().setRegion(inside, owner);
      const before = w.state.objects.size;
      await pasteKey();
      expect(added(w, before).length, owner).toBe(4);
      expect(landsInside(added(w, before)), owner).toBe(false);
    }
    s().setAssistantOpen(true);
    s().setRegion(inside, 'agent');
    const before = w.state.objects.size;
    await pasteKey();
    expect(landsInside(added(w, before))).toBe(true);
  });

  spec('EDIT-54', 'the abab row grows into abababab with one Ctrl+V into a region painted beside it', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    s().setEditMode({ mode: 'generate' });
    s().setRegion(rect({ x: origin.x + 4, y: origin.y }, 4, 1), 'generator');
    await pasteKey();
    const line = [...w.state.objects.values()].filter((o) => o.position.y === origin.y && !o.locked)
      .sort((a, b) => a.position.x - b.position.x).map((o) => o.catalogId);
    expect(line).toEqual([ROSE, DAISY, ROSE, DAISY, ROSE, DAISY, ROSE, DAISY]);
  });

  spec('EDIT-54', 'a copy from another map, pasted from the system clipboard, lands where it was copied there, held inside this map', async () => {
    const w = world();
    const origin = w.openGround(8, 6);
    open(w);
    stopBridge = installClipboardBridge();
    const pair = (from: MacroCoord) => encodeArrangement({
      members: [{ catalogId: ROSE, x: 0, y: 0, rotation: 0, rise: 0 }, { catalogId: DAISY, x: 1, y: 0, rotation: 0, rise: 0 }],
      w: 2, h: 1, origin: from,
    });
    const before = w.state.objects.size;
    key('selection.paste');
    pasteEvent(pair({ x: origin.x + 3, y: origin.y + 2 }));
    await new Promise((r) => setTimeout(r, 0));
    expect([at(w, { x: origin.x + 3, y: origin.y + 2 }), at(w, { x: origin.x + 4, y: origin.y + 2 })].map((p) => p.map((o) => o.catalogId)))
      .toEqual([[ROSE], [DAISY]]);
    // Copied from far beyond this map's edge: the search starts inside the map and still finds room.
    key('selection.paste');
    pasteEvent(pair({ x: 1000, y: 1000 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(w.state.objects.size).toBe(before + 4);
    expect(toasts).not.toContain('There is no room for the copy here or nearby');
  });

  spec('EDIT-56', 'the menu Paste places one copy with its top-left on the pressed cell and selects it', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    expect(await runCommand('selection.paste', { x: origin.x + 5, y: origin.y + 4 })).toMatchObject({ ok: true });
    const daisies = objectsOf(w, DAISY).filter((o) => o.position.y === origin.y + 4);
    expect(daisies.map((o) => o.position)).toEqual([{ x: origin.x + 6, y: origin.y + 4 }, { x: origin.x + 8, y: origin.y + 4 }]);
    expect(selected()).toHaveLength(4);
    expect(selected()).toContain(daisies[0]!.id);
  });

  spec('EDIT-57', 'a copy that does not fit at the cell goes whole to the nearest open ground, and the toast says so', () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    toasts = [];
    const before = w.state.objects.size;
    pasteAtCell({ x: origin.x + 1, y: origin.y });
    expect(w.state.objects.size).toBe(before + 4);
    const copies = [...w.state.objects.values()].slice(before);
    const ys = new Set(copies.map((o) => o.position.y));
    expect(ys.size, 'the copy keeps its row').toBe(1);
    expect([...ys][0]).not.toBe(origin.y);
    expect(toasts).toEqual(['There was no room here, so the copy was placed nearby']);
  });

  spec('EDIT-57', 'with no open ground in reach nothing changes and the toast says there is no room', () => {
    const w = world();
    const origin = w.openGround(3, 3);
    placeItem(w, ROSE, origin);
    open(w);
    // A copy wider than the planet: two hundred roses in a row.
    s().setClipboard({ members: Array.from({ length: 200 }, (_, i) => ({ catalogId: ROSE, x: i, y: 0, rotation: 0, rise: 0 })), w: 200, h: 1 });
    const before = w.fingerprint();
    pasteAtCell(origin);
    expect(w.fingerprint()).toBe(before);
    expect(toasts).toContain('There is no room for the copy here or nearby');
  });

  spec('EDIT-57', 'Ctrl+V on a map with no room for the copy changes nothing and says there is no room', async () => {
    const w = world();
    open(w);
    s().setClipboard({ members: Array.from({ length: 200 }, (_, i) => ({ catalogId: ROSE, x: i, y: 0, rotation: 0, rise: 0 })), w: 200, h: 1 });
    const before = w.fingerprint();
    await pasteKey();
    expect(w.fingerprint()).toBe(before);
    expect(toasts).toEqual(['There is no room for the copy here or nearby']);
    expect(selected()).toEqual([]);
  });

  spec('EDIT-58', 'a copy from a plateau lands on the ground under it, and never splits across a cliff', async () => {
    const w = world();
    const origin = w.openGround(16, 12);
    plateau(w, origin, 6, 4, 2);
    const flowers = [0, 1, 2].map((i) => placeItem(w, i % 2 ? DAISY : ROSE, { x: origin.x + 1 + i, y: origin.y + 1 })!);
    open(w);
    expect(flowers.every((f) => surfaceElevationAt(w.state, f.position.x, f.position.y) === 2)).toBe(true);
    select(...flowers);
    key('selection.copy');
    // Open ground below the plateau, at layer 0.
    pasteAtCell({ x: origin.x + 9, y: origin.y + 8 });
    const low = [...w.state.objects.values()].filter((o) => o.position.y === origin.y + 8);
    expect(low).toHaveLength(3);
    expect(low.every((o) => o.elevation === 0)).toBe(true);
    // Straddling the plateau's edge: the row moves whole onto one height.
    const plan = [...w.state.objects.values()].length;
    pasteAtCell({ x: origin.x + 5, y: origin.y + 2 });
    const added = [...w.state.objects.values()].slice(plan);
    expect(added).toHaveLength(3);
    expect(new Set(added.map((o) => surfaceElevationAt(w.state, o.position.x, o.position.y))).size).toBe(1);
  });

  spec('EDIT-58', 'a copied ramp lands against the matching cliff of a plateau of the same shape, turned as it was', () => {
    const w = world();
    const origin = w.openGround(26, 12);
    const from = { x: origin.x + 3, y: origin.y + 3 }, to = { x: origin.x + 15, y: origin.y + 3 };
    plateau(w, from, 6, 6, 1);
    plateau(w, to, 6, 6, 1);
    const ramps = [{ x: from.x + 3, y: from.y }, { x: from.x, y: from.y + 3 }].map((c) => placeItem(w, RAMP, c)!);
    expect(ramps.map((r) => r.rotation)).toEqual([180, 270]);
    open(w);
    for (const ramp of ramps) {
      select(ramp);
      key('selection.copy');
      const outline = objectRect(ramp);
      const before = w.state.objects.size;
      pasteAtCell({ x: Math.floor(outline.x) + 12, y: Math.floor(outline.y) });
      const [copy] = added(w, before);
      expect(copy && { y: copy.position.y, rotation: copy.rotation, elevation: copy.elevation })
        .toEqual({ y: ramp.position.y, rotation: ramp.rotation, elevation: 1 });
      expect(Math.abs(copy!.position.x - (ramp.position.x + 12))).toBeLessThanOrEqual(0.5);
    }
  });

  spec('EDIT-59', 'a one-of-a-kind building already on the planet is left out of a paste, the rest placed, and the toast says why', () => {
    const w = world();
    const origin = w.openGround(24, 12);
    const cabin = placeItem(w, CABIN, origin)!;
    const rose = placeItem(w, ROSE, { x: origin.x + 6, y: origin.y })!;
    open(w);
    expect(cabin).toBeTruthy();
    select(cabin, rose);
    key('selection.copy');
    toasts = [];
    pasteAtCell({ x: origin.x + 10, y: origin.y + 8 });
    expect(objectsOf(w, CABIN)).toHaveLength(1);
    expect(objectsOf(w, ROSE)).toHaveLength(2);
    expect(toasts).toContain('1 object was left out because the planet already has as many as it can hold');
  });
});

describe('Ctrl gestures', () => {
  spec('EDIT-60', 'a Ctrl+drag from a selected object drags a copy and leaves the originals, and the copy becomes the selection', () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    holdCtrl(true);
    press(flowers[0]!.position, { x: origin.x + 2, y: origin.y + 2 }, { x: origin.x + 4, y: origin.y + 3 });
    holdCtrl(false);
    expect(flowers.every((f) => w.state.objects.get(f.id)?.position.x === f.position.x)).toBe(true);
    const copies = at(w, { x: origin.x + 4, y: origin.y + 3 });
    expect(copies.map((o) => o.catalogId)).toEqual([ROSE]);
    expect(selected()).toHaveLength(4);
    expect(selected().every((id) => !flowers.some((f) => f.id === id))).toBe(true);
    w.undo();
    expect(objectsOf(w, ROSE), 'one undo step').toHaveLength(2);
  });

  spec('EDIT-60', 'a Ctrl+click on a selected object still takes it out, and a Ctrl+drag from open map still bands', () => {
    const { at: origin, flowers } = row();
    select(...flowers);
    holdCtrl(true);
    press(flowers[1]!.position);
    expect(selected()).toEqual([flowers[0]!.id, flowers[2]!.id, flowers[3]!.id]);
    s().clearSelection();
    press({ x: origin.x, y: origin.y + 3 }, { x: origin.x + 1, y: origin.y + 1 }, { x: origin.x + 1, y: origin.y });
    expect(selected().sort()).toEqual([flowers[0]!.id, flowers[1]!.id].sort());
  });

  spec('EDIT-61', 'Cut copies the selection and deletes it as one undo step', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.cut');
    expect(flowers.every((f) => !w.state.objects.has(f.id))).toBe(true);
    pasteAtCell(origin);
    expect(at(w, origin).map((o) => o.catalogId)).toEqual([ROSE]);
  });

  spec('EDIT-63', 'copy and paste are not offered in the planet editor', () => {
    const { w, flowers } = row();
    select(...flowers);
    const session = { entryId: null, name: '', nameReviewed: true } as unknown as PlanetSession;
    setStoreState({ planetSession: session });
    expect(selected()).toHaveLength(4);
    key('selection.copy');
    expect(s().clipboard).toBeNull();
    expect(w.state.objects.size).toBeGreaterThan(4);
  });
});

describe('roads in a copy', () => {
  spec('EDIT-58', 'pasted roads go on the ground they land on with their objects', () => {
    const w = world();
    const origin = w.openGround(12, 8);
    const road = w.object(w.place(ROAD, origin.x, origin.y).id!)!;
    const rose = placeItem(w, ROSE, { x: origin.x + 1, y: origin.y })!;
    w.stroke(rect({ x: origin.x + 6, y: origin.y + 4 }, 4, 3), TerrainType.Mountain, 1);
    open(w);
    select(road, rose);
    key('selection.copy');
    pasteAtCell({ x: origin.x + 7, y: origin.y + 5 });
    const pasted = [...w.state.objects.values()].filter((o) => o.position.y === origin.y + 5);
    expect(pasted.map((o) => o.catalogId).sort()).toEqual([ROAD, ROSE].sort());
    expect(pasted.every((o) => o.elevation === 1)).toBe(true);
  });
});

describe('pasting onto the same objects', () => {
  const merged = (n: number) => translateFor('en', 'paste.merged', { n });
  const mergedAll = translateFor('en', 'paste.merged_all');
  const nearby = translateFor('en', 'paste.nearby');
  const line = (w: SpecWorld, y: number) => [...w.state.objects.values()].filter((o) => o.position.y === y && !o.locked)
    .sort((a, b) => a.position.x - b.position.x).map((o) => o.catalogId);

  spec('EDIT-57', 'a copy laid over the same objects merges into them, places the rest where it was asked, and says how many merged', () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    toasts = [];
    const before = w.state.objects.size;
    // Two cells right of the original, the copy's first two flowers fall on the original's last two.
    pasteAtCell({ x: origin.x + 2, y: origin.y });
    expect(line(w, origin.y)).toEqual([ROSE, DAISY, ROSE, DAISY, ROSE, DAISY]);
    const copy = added(w, before);
    expect(copy.map((o) => o.position.x - origin.x), 'only the rest is placed').toEqual([4, 5]);
    expect(flowers.every((f) => w.object(f.id)), 'the originals stand as they were').toBe(true);
    expect(selected().sort(), 'the merged originals and the new flowers are the selection')
      .toEqual([flowers[2]!.id, flowers[3]!.id, ...copy.map((o) => o.id)].sort());
    expect(toasts).toEqual([merged(2)]);
  });

  spec('EDIT-57', 'an object facing another way is not the same: the copy goes nearby whole, as before', () => {
    const w = world();
    const origin = w.openGround(12, 8);
    const sideboard = w.object(w.place(SIDEBOARD, origin.x, origin.y).id!)!;
    const turned = w.object(w.place(SIDEBOARD, origin.x + 4, origin.y, { rotation: 90 }).id!)!;
    expect([sideboard.rotation, turned.rotation]).toEqual([0, 90]);
    open(w);
    select(sideboard);
    key('selection.copy');
    toasts = [];
    const before = w.state.objects.size;
    pasteAtCell(turned.position);
    const copy = added(w, before);
    expect(copy, 'the copy is placed whole').toHaveLength(1);
    expect(copy[0]!.position, 'beside, not on, the turned sideboard').not.toEqual(turned.position);
    expect(w.object(turned.id)).toEqual(turned);
    expect(toasts).toEqual([nearby]);
  });

  spec('EDIT-57', 'a copy whose rest does not fit after merging goes nearby whole, merging nothing', () => {
    const { w, at: origin, flowers } = row();
    // A daisy where the copy's first new rose would go.
    const blocker = placeItem(w, DAISY, { x: origin.x + 4, y: origin.y })!;
    open(w);
    select(...flowers);
    key('selection.copy');
    toasts = [];
    const before = w.state.objects.size;
    pasteAtCell({ x: origin.x + 2, y: origin.y });
    const copy = added(w, before);
    expect(copy, 'the whole copy is placed').toHaveLength(4);
    expect(overlaps(outline(copy), outline([...flowers, blocker])), 'on open ground').toBe(false);
    expect(toasts).toEqual([nearby]);
  });

  spec('EDIT-54', 'a plain Ctrl+V with nothing picked still lays the copy beside the original, merging nothing', async () => {
    const { w, flowers } = row();
    select(...flowers);
    key('selection.copy');
    toasts = [];
    const before = w.state.objects.size;
    await pasteKey();
    const copy = added(w, before);
    expect(copy, 'a whole new copy').toHaveLength(4);
    expect(overlaps(outline(copy), outline(flowers))).toBe(false);
    expect(touches(outline(copy), outline(flowers))).toBe(true);
    expect(selected().sort()).toEqual(copy.map((o) => o.id).sort());
    expect(toasts).toEqual([]);
  });

  spec('EDIT-72', 'one undo takes back a merged paste and gives back the selection before it', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    const before = w.fingerprint();
    const count = w.state.objects.size;
    expect(await runCommand('selection.paste', { x: origin.x + 2, y: origin.y })).toMatchObject({ ok: true });
    expect(w.state.objects.size).toBe(count + 2);
    expect(selected()).toHaveLength(4);
    key('history.undo');
    expect(w.fingerprint(), 'the map as it was').toBe(before);
    expect(selected(), 'the selection before the paste').toEqual(flowers.map((f) => f.id));
  });

  spec('EDIT-57', 'a copy laid exactly on the same objects places nothing, keeps a locked one locked, selects the originals and says nothing new was placed', () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    w.state.objects.set(flowers[0]!.id, { ...flowers[0]!, locked: true });
    s().clearSelection();
    toasts = [];
    const before = w.fingerprint();
    pasteAtCell(origin);
    expect(w.fingerprint(), 'nothing changes').toBe(before);
    expect(w.object(flowers[0]!.id)?.locked, 'the locked rose stays locked').toBe(true);
    expect(selected().sort(), 'the originals are the selection').toEqual(flowers.map((f) => f.id).sort());
    expect(toasts).toEqual([mergedAll]);
  });

  spec('EDIT-57', 'in a region painted over the original and two cells on, Ctrl+V merges the copy where it adds pieces, not where it adds none', async () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    key('selection.copy');
    toasts = [];
    s().setEditMode({ mode: 'generate' });
    s().setRegion(rect(origin, 6, 1), 'generator');
    await pasteKey();
    expect(line(w, origin.y)).toEqual([ROSE, DAISY, ROSE, DAISY, ROSE, DAISY]);
    expect(toasts).toEqual([merged(2)]);
  });

  spec('EDIT-60', 'a Ctrl+drag copy dropped over the same objects merges into them and places the rest', () => {
    const { w, at: origin, flowers } = row();
    select(...flowers);
    const before = w.state.objects.size;
    holdCtrl(true);
    press(flowers[0]!.position, { x: origin.x + 1, y: origin.y }, { x: origin.x + 2, y: origin.y });
    holdCtrl(false);
    expect(line(w, origin.y)).toEqual([ROSE, DAISY, ROSE, DAISY, ROSE, DAISY]);
    const copy = added(w, before);
    expect(copy).toHaveLength(2);
    expect(selected().sort()).toEqual([flowers[2]!.id, flowers[3]!.id, ...copy.map((o) => o.id)].sort());
    w.undo();
    expect(w.state.objects.size, 'one undo step').toBe(before);
  });
});
