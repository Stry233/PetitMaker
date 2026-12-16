// @vitest-environment jsdom
/**
 * Backing out (UI-12) over a spec world opened in the editor store: states entered through the
 * editor's own verbs, then Escape as its command runs it, and Delete as the same newest state reads it;
 * where keyboard focus and floating surfaces meet the map; and Android's back over the page's back stack.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import fc from 'fast-check';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { useRef, useState } from 'react';
import { spec } from '../../_support/spec';
import { emptyView } from '../../../agent/panel';
import { makeJob, panelProps, renderWithI18n } from '../../_support/agent-panel';
import { TOUR_OFFERED, TOUR_SEEN_KEY } from '../../_support/tour';
import { useKeybinds } from '../../../state/keymap/store';
import { I18nProvider } from '../../../i18n/context';
import { PanelShell } from '../../../ui/agent/PanelShell';
import { ExpandedField } from '../../../ui/agent/foot/ExpandedField';
import { ModalShell } from '../../../ui/primitives/window/ModalShell';
import { AnchoredConfirm } from '../../../ui/primitives/window/AnchoredConfirm';
import { useEditorShortcuts } from '../../../ui/shell/use-editor-shortcuts';
import { ShelfSearchField } from '../../../ui/shell/bars/shelf/ShelfSearchField';
import { AwayOwner } from '../../../ui/primitives/surface/away';
import { useContextHelp } from '../../../ui/help/use-context-help';
import { Shell } from '../../../ui/shell/Shell';
import { enterBack, leaveBack, type BackEntry } from '../../../platform/input/back-stack';
import { watchBackGesture } from '../../../platform/input/back-gesture';
import { world, type SpecWorld } from '../_world';
import { placeItem } from '../editing/_editing';
import { resetStore, setStoreState, armedEditMode } from '../../_support/store';
import { useEditorStore, type EditorStore } from '../../../state/store';
import { ToolType } from '../../../state/editing/vocabulary';
import { isContentMode } from '../../../state/editing/edit-mode';
import { explorerUnfolded } from '../../../state/slices/blueprint';
import { COMMAND_BY_ID, type CommandContext } from '../../../editor/commands/commands';
import { closeBrushBar, finishRegionPainting, watchBackKey, watchBackStack } from '../../../editor/back/back-out';
import { toggleAgentRegion } from '../../../editor/editing/region-brush';
import { __setBlueprintLibrary, beginBlueprintFrame, unfoldBlueprintLibrary } from '../../../editor/editing/blueprint';
import { createBlueprintLibrary, memoryBlueprintBackend } from '../../../io/storage/blueprint-library';
import { runs } from '../../_support/property';
import type { BlockRef } from '../../../state/selection/selection';
import type { PlacedObject } from '../../../core/model/types';
import { handWebSurfaces } from '../../_support/frame-surfaces';

handWebSurfaces();

const TREE = 'tree-apple';
const STALL = 'other-medium-trading-rack';
/** A card the brush bar takes: one laid many at a time (EDIT-69). */
const FLOWER = 'flower-rose';
const s = (): EditorStore => useEditorStore.getState();
const key = (id: string): void => COMMAND_BY_ID.get(id)!.run({ toggleMenu: () => {} } as unknown as CommandContext);
const escape = (): void => key('selection.deselect');

/** Two trees on open ground, opened in the editor with the Hand tool up. */
function open(): { w: SpecWorld; a: PlacedObject; b: PlacedObject } {
  const w = world();
  const at = w.openGround(10, 6);
  const a = placeItem(w, TREE, { x: at.x + 1, y: at.y + 1 })!;
  const b = placeItem(w, TREE, { x: at.x + 5, y: at.y + 1 })!;
  setStoreState({ gridState: w.state, commandExecutor: w.sandbox.executor, selection: [], ...armedEditMode({ tool: ToolType.Hand }) });
  return { w, a, b };
}

const objectRef = (o: PlacedObject): BlockRef => ({ kind: 'object', id: o.id });

/** The object shelf's brush bar stands, holding the card armed in it as part of its own state. */
const barOpen = (st: EditorStore): boolean => st.objectBrushBar && st.editMode.mode === 'object';

/** What a person sees standing, each as a key that changes when the state is entered anew; null
 *  where it does not stand. Listed outer first, the order states entering together take. */
const FACTS: readonly (readonly [string, (st: EditorStore) => string | null])[] = [
  ['assistant', (st) => (st.assistantOpen ? 'open' : null)],
  ['what\'s this', (st) => (st.whatsThis ? 'on' : null)],
  ['painting', (st) => (st.selectingRegion && st.regionSelectionOwner !== 'blueprint' ? st.regionSelectionOwner : null)],
  ['brush bar', (st) => (barOpen(st) ? JSON.stringify(st.editMode.arming) : null)],
  ['note tool', (st) => (st.editMode.mode === 'annotate' && st.annotationTool !== 'none' ? st.annotationTool : null)],
  ['explorer', (st) => (explorerUnfolded(st.blueprintStep) ? String(st.blueprintStep.id) : null)],
  ['frame step', (st) => (st.blueprintStep.at === 'frame' ? String(st.blueprintStep.id) : null)],
  ['armed', (st) => (!barOpen(st) && st.editMode.arming.kind !== 'none' && (isContentMode(st.editMode.mode) || st.editMode.mode === 'object')
    ? `${st.editMode.mode}:${JSON.stringify(st.editMode.arming)}` : null)],
  ['selection', (st) => (st.selection.length > 0 ? JSON.stringify(st.selection) : null)],
  ['menu', (st) => (st.contextMenu ? JSON.stringify(st.contextMenu.target) : null)],
];

const facts = (): Map<string, string> => {
  const out = new Map<string, string>();
  for (const [name, read] of FACTS) { const k = read(s()); if (k !== null) out.set(name, k); }
  return out;
};

/** The standing states in the order they were entered, kept by reading the facts after each act:
 *  a state standing anew or under a new key goes to the top, one no longer standing leaves. */
class Entered {
  order: string[] = [];
  keys = new Map<string, string>();
  /** The selection a step put down as it opened, under the step's name, which backing out of it gives back. */
  setAside = new Map<string, string>();
  read(): void {
    const now = facts();
    const ended = now.has('selection') ? undefined : this.keys.get('selection');
    // A step opening over another takes over the selection that one put aside.
    const handed = SETS_ASIDE.map((step) => (now.has(step) ? undefined : this.setAside.get(step))).find((k) => k !== undefined);
    for (const step of SETS_ASIDE) {
      const opened = now.has(step) && now.get(step) !== this.keys.get(step);
      if (opened && (ended ?? handed) !== undefined) this.setAside.set(step, (ended ?? handed)!);
      else if (!now.has(step)) this.setAside.delete(step);
    }
    this.order = this.order.filter((name) => now.has(name) && now.get(name) === this.keys.get(name));
    for (const [name] of now) if (!this.order.includes(name)) this.order.push(name);
    this.keys = now;
  }
}

/** The steps that put the map's selection aside as they open and give it back when backed out of (EDIT-25). */
const SETS_ASIDE = ['explorer', 'frame step'];

/** The ways a person enters a state, each through the editor's own verbs. */
function acts(a: PlacedObject, b: PlacedObject): Record<string, () => void> {
  return {
    assistant: () => s().setAssistantOpen(true),
    brush: () => s().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } }),
    eraser: () => s().setEditMode({ mode: 'mountain', arm: { kind: 'erase' } }),
    item: () => s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: STALL } }),
    'other item': () => s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: TREE } }),
    'select a': () => s().setSelection([objectRef(a)]),
    'select both': () => s().setSelection([objectRef(a), objectRef(b)]),
    'agent painting': () => { if (!s().selectingRegion) toggleAgentRegion(); },
    'brush bar': () => { s().setEditMode({ mode: 'object' }); s().setObjectBrushBar(true); },
    'what\'s this': () => s().setWhatsThis(true),
    'generate scope': () => { s().setEditMode({ mode: 'generate' }); s().setSelectingRegion(true, 'generator'); },
    notes: () => s().setEditMode({ mode: 'annotate' }),
    explorer: () => { s().setEditMode({ mode: 'blueprint' }); unfoldBlueprintLibrary(true); },
    'frame step': () => { s().setEditMode({ mode: 'blueprint' }); beginBlueprintFrame(); },
    menu: () => s().setContextMenu({ x: 0, y: 0, target: objectRef(b), mode: 'pc' }),
    delete: () => key('selection.delete'),
  };
}

let stops: (() => void)[] = [];
beforeEach(() => {
  resetStore();
  stops = [__setBlueprintLibrary(createBlueprintLibrary(memoryBlueprintBackend())), watchBackStack()];
});
afterEach(() => { for (const stop of stops.reverse()) stop(); });

describe('backing out', () => {
  spec('UI-12', 'over random states entered one after another, each Escape ends exactly the newest standing state, and as many presses as states stood reach rest', () => {
    const { a: x, b: y } = open();
    const names = Object.keys(acts(x, y));
    fc.assert(fc.property(fc.array(fc.constantFrom(...names), { minLength: 2, maxLength: 9 }), (done) => {
      resetStore();
      const { a, b } = open();
      const verbs = acts(a, b);
      const entered = new Entered();
      for (const name of done) {
        verbs[name]!();
        entered.read();
      }
      const at = done.join(', ');
      const standing = entered.order.length;
      let presses = 0;
      while (entered.order.length > 0) {
        const newest = entered.order[entered.order.length - 1]!;
        const before = new Map(entered.keys);
        escape();
        presses++;
        const now = facts();
        expect(now.has(newest) && now.get(newest) === before.get(newest), `${at}: Escape ${presses} left ${newest} standing`).toBe(false);
        for (const [name, k] of before) if (name !== newest) expect(now.get(name), `${at}: Escape ${presses} on ${newest} changed ${name}`).toBe(k);
        // A step backed out of gives back the selection it put aside, which then stands newest.
        const givenBack = entered.setAside.get(newest);
        for (const [name, k] of now) if (!before.has(name)) expect([name, k], `${at}: Escape ${presses} entered ${name}`).toEqual(['selection', givenBack]);
        entered.read();
        expect(presses, `${at}: more presses than states`).toBeLessThanOrEqual(standing + 1);
      }
      const rest = facts();
      escape();
      expect(facts(), `${at}: Escape at rest`).toEqual(rest);
    }), runs(150));
  });

  spec('EDIT-24', 'an object selected under an armed item clears first, a selection made before arming is already put down', () => {
    const { a } = open();
    s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: STALL } });
    s().setSelection([objectRef(a)]);
    escape();
    expect(s().selection).toEqual([]);
    expect(s().editMode.arming.kind).toBe('item');
    escape();
    expect(s().editMode.arming.kind).toBe('none');
  });

  spec('UI-12', 'a selection made after the assistant opened clears before the panel folds, and the panel folds before an older selection', () => {
    const { a } = open();
    s().setAssistantOpen(true);
    s().setSelection([objectRef(a)]);
    escape();
    expect(s().selection).toEqual([]);
    expect(s().assistantOpen).toBe(true);
    s().setSelection([objectRef(a)]);
    s().setAssistantOpen(false);
    s().setAssistantOpen(true);
    escape();
    expect(s().assistantOpen).toBe(false);
    expect(s().selection).toEqual([objectRef(a)]);
  });

  spec('UI-12', 'Escape ends Generate\'s and the assistant\'s painting before the item armed under it, which stays armed', () => {
    open();
    for (const start of [() => s().setSelectingRegion(true, 'generator'), () => toggleAgentRegion()]) {
      s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: STALL } });
      start();
      expect(s().selectingRegion).toBe(true);
      escape();
      expect(s().selectingRegion).toBe(false);
      expect(s().editMode.arming.kind).toBe('item');
      escape();
      expect(s().editMode.arming.kind).toBe('none');
    }
  });

  spec('EDIT-64', 'one Escape puts the brush bar away with the card armed in it, however the card was armed', () => {
    open();
    for (const armFirst of [true, false]) {
      s().setEditMode({ mode: 'object', arm: { kind: 'none' } });
      if (armFirst) s().setEditMode({ arm: { kind: 'item', itemId: FLOWER } });
      s().setObjectBrushBar(true);
      if (!armFirst) s().setEditMode({ arm: { kind: 'item', itemId: FLOWER } });
      expect(s().objectBrushBar).toBe(true);
      escape();
      expect([s().objectBrushBar, s().editMode.arming.kind]).toEqual([false, 'none']);
    }
  });

  spec('EDIT-64', 'the brush bar\'s Done puts the bar away and keeps the card armed, where a back-out puts both down', () => {
    open();
    s().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: FLOWER } });
    s().setObjectBrushBar(true);
    expect(s().objectBrushBar).toBe(true);
    closeBrushBar('keep');
    expect([s().objectBrushBar, s().editMode.arming.kind]).toEqual([false, 'item']);
    s().setObjectBrushBar(true);
    closeBrushBar('put-down');
    expect([s().objectBrushBar, s().editMode.arming.kind]).toEqual([false, 'none']);
  });

  spec('UI-12', 'the region screen\'s Done ends the painting as a back-out does and keeps the region', () => {
    open();
    s().setEditMode({ mode: 'generate' });
    for (const end of [finishRegionPainting, escape]) {
      s().setSelectingRegion(true, 'generator');
      s().commitRegion([{ x: 2, y: 2 }]);
      end();
      expect([s().selectingRegion, s().regions.generator?.cells]).toEqual([false, [{ x: 2, y: 2 }]]);
    }
  });

  spec('UI-12', 'Delete acts on the newest state: under the map\'s menu it reaches nothing on the map', () => {
    const { w, a, b } = open();
    s().setSelection([objectRef(a), objectRef(b)]);
    s().setContextMenu({ x: 0, y: 0, target: objectRef(a), mode: 'pc' });
    key('selection.delete');
    expect(w.state.objects.has(a.id) && w.state.objects.has(b.id)).toBe(true);
    escape();
    expect(s().contextMenu).toBeNull();
    expect(s().selection).toEqual([objectRef(a), objectRef(b)]);
  });

  spec('UI-12', 'Delete passes over the assistant panel and the brush bar, which give it no meaning, to the selection under them', () => {
    const { w, a } = open();
    s().setEditMode({ mode: 'object' });
    s().setSelection([objectRef(a)]);
    s().setAssistantOpen(true);
    s().setObjectBrushBar(true);
    key('selection.delete');
    expect(w.state.objects.has(a.id)).toBe(false);
    expect([s().assistantOpen, s().objectBrushBar]).toEqual([true, true]);
  });

  spec('UI-21', 'What\'s this? is the newest state while it stands: one back-out ends it and nothing under it', () => {
    const { a } = open();
    s().setSelection([objectRef(a)]);
    s().setWhatsThis(true);
    escape();
    expect(s().whatsThis).toBe(false);
    expect(s().selection).toEqual([objectRef(a)]);
  });

  spec('BLUE-04', 'a frame step started in the unfolded explorer leaves with one Escape, and Delete in it deletes no blueprint', () => {
    open();
    s().setEditMode({ mode: 'blueprint' });
    unfoldBlueprintLibrary(true);
    beginBlueprintFrame(null, 'explorer');
    key('selection.delete');
    expect(s().blueprintStep.at).toBe('frame');
    escape();
    expect(s().blueprintStep).toMatchObject({ at: 'strip', reopening: true });
  });
});

const VERBS = { onSend: () => {}, onStop: () => {}, onGateAnswer: () => {} };

describe('backing out where focus and floating surfaces meet the map', () => {
  let release = (): void => {};
  beforeEach(() => {
    useKeybinds.getState().resetAll();
    release = watchBackKey();
  });
  afterEach(() => {
    cleanup();
    release();
    useKeybinds.getState().resetAll();
  });

  describe('Escape follows the order states were entered in', () => {
    spec('UI-12', 'with focus left on an assistant button, Escape clears a map selection made after it and leaves the panel open', () => {
      const { a } = open();
      s().setAssistantOpen(true);
      const ui = renderWithI18n(<PanelShell {...panelProps({ view: emptyView(), connected: true, now: 0, ...VERBS })} />);
      const button = ui.getByTestId('panel-shell').querySelector('button')!;
      button.focus();
      act(() => { s().setSelection([{ kind: 'object', id: a.id }]); });
      fireEvent.keyDown(button, { key: 'Escape' });
      expect(s().selection).toEqual([]);
      expect(s().assistantOpen).toBe(true);
      fireEvent.keyDown(button, { key: 'Escape' });
      expect(s().assistantOpen).toBe(false);
    });

    spec('UI-12', 'Escape on a question inside the assistant closes the question alone', async () => {
      s().setAssistantOpen(true);
      const built = makeJob({ outcome: 'done', checkpoints: [{ undoIndex: 0, label: 'job' }] });
      const props = panelProps({ view: emptyView({ jobs: [built] }), connected: true, now: 0, undoDepth: 2, onRewindAll: () => {}, ...VERBS });
      const ui = renderWithI18n(<PanelShell {...props} />);
      fireEvent.click(ui.getByTestId('request-rewind'));
      const cancel = ui.getByTestId('request-rewind-cancel');
      fireEvent.keyDown(cancel, { key: 'Escape' });
      await waitFor(() => expect(ui.queryByTestId('request-rewind-confirm')).toBeNull());
      expect(s().assistantOpen).toBe(true);
    });

    spec('UI-12', 'Escape leaves a job\'s record for its stage, and only the next one folds the panel', async () => {
      s().setAssistantOpen(true);
      const job = makeJob({
        outcome: 'done', summary: 'A hut stands by the shore.',
        ops: [{ callId: 'hut', name: 'place_object', status: 'ok', summary: '', isRead: false, detail: { objects: 1 } }],
      });
      const ui = renderWithI18n(<PanelShell {...panelProps({ view: emptyView({ jobs: [job] }), connected: true, now: 0, ...VERBS })} />);
      fireEvent.click(ui.getByTestId('stage-open-process'));
      const back = await waitFor(() => ui.getByTestId('sheet-back'));
      back.focus();
      fireEvent.keyDown(back, { key: 'Escape' });
      await waitFor(() => expect(ui.queryByTestId('process-sheet')).toBeNull());
      expect(ui.getByTestId('stage')).toBeTruthy();
      expect(s().assistantOpen).toBe(true);
      fireEvent.keyDown(ui.getByTestId('panel-shell'), { key: 'Escape' });
      expect(s().assistantOpen).toBe(false);
    });

    spec('UI-12', 'a map selection made while the expanded field stands clears first, then the card folds', () => {
      const { a } = open();
      const onClose = vi.fn();
      function Card() {
        const anchor = useRef<HTMLDivElement | null>(null);
        return <ExpandedField anchor={anchor} open seat={{ left: 10, top: 400, width: 300, height: 40 }} reduced
          value="a long draft" placeholder="" disabled={false} onChange={() => {}} onSend={() => {}} onClose={onClose} />;
      }
      const ui = render(<MotionConfig reducedMotion="always"><I18nProvider><Card /></I18nProvider></MotionConfig>);
      act(() => { s().setSelection([{ kind: 'object', id: a.id }]); });
      const field = ui.getByTestId('field-expanded-input');
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(s().selection).toEqual([]);
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledOnce();
    });

    spec('UI-12', 'Escape in a search field clears its words first, and backs out once it is empty', () => {
      s().setAssistantOpen(true);
      function Search() {
        const [value, setValue] = useState('');
        return <ShelfSearchField value={value} onChange={setValue} ariaLabel="Search" />;
      }
      const ui = render(<I18nProvider><Search /></I18nProvider>);
      const field = ui.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement;
      fireEvent.change(field, { target: { value: 'tree' } });
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(field.value).toBe('');
      expect(s().assistantOpen).toBe(true);
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(s().assistantOpen).toBe(false);
    });

    spec('UI-12', 'rebinding the back key moves every back-out, windows included', () => {
      useKeybinds.getState().rebind('selection.deselect', 'q');
      const onClose = vi.fn();
      render(<I18nProvider><ModalShell open onClose={onClose} ariaLabel="Window"><button type="button">Inside</button></ModalShell></I18nProvider>);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(document.body, { key: 'q' });
      expect(onClose).toHaveBeenCalledOnce();
    });
  });

  describe('the back key itself', () => {
    spec('UI-12', 'with the back command left unbound, Escape still closes a window, a menu or a question, and nothing on the map', () => {
      const { a } = open();
      useKeybinds.getState().clear('selection.deselect');
      s().setSelection([{ kind: 'object', id: a.id }]);
      const onClose = vi.fn();
      render(<I18nProvider><ModalShell open onClose={onClose} ariaLabel="Window"><button type="button">Inside</button></ModalShell></I18nProvider>);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledOnce();
      cleanup();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(s().selection).toEqual([{ kind: 'object', id: a.id }]);
    });

    spec('UI-21', 'What\'s this? ends on the back key as it is bound, the newest state while it stands', () => {
      const { a } = open();
      useKeybinds.getState().rebind('selection.deselect', 'q');
      s().setSelection([{ kind: 'object', id: a.id }]);
      function Help() { useContextHelp(); return null; }
      render(<I18nProvider><Help /></I18nProvider>);
      act(() => { s().setWhatsThis(true); });
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(s().whatsThis).toBe(true);
      fireEvent.keyDown(document.body, { key: 'q' });
      expect(s().whatsThis).toBe(false);
      expect(s().selection).toEqual([{ kind: 'object', id: a.id }]);
    });

    spec('UI-12', 'with the interface hidden, Escape first shows it again, and only then backs out of what stood under it', () => {
      const { a } = open();
      useEditorStore.setState({ locale: 'en' });
      // A browser already offered the tour, so no welcome window stands over the map.
      localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
      const ui = render(<MotionConfig reducedMotion="always"><I18nProvider><Shell><div data-testid="map-views" /></Shell></I18nProvider></MotionConfig>);
      act(() => { s().setSelection([{ kind: 'object', id: a.id }]); });
      const veiled = () => ui.getByTestId('shell-frame-veil').style.visibility === 'hidden';
      act(() => { fireEvent.click(ui.getByRole('button', { name: 'Hide interface' })); });
      expect(veiled()).toBe(true);
      act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
      expect(veiled()).toBe(false);
      expect(s().selection).toEqual([{ kind: 'object', id: a.id }]);
      act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
      expect(s().selection).toEqual([]);
    });
  });

  describe('keys inside an open question', () => {
    spec('UI-12', 'Delete, R, the turn key and Ctrl+A pressed inside a question reach nothing on the map', () => {
      const { a, b } = open();
      s().setSelection([{ kind: 'object', id: a.id }]);
      const rotation = () => [a.id, b.id].map((id) => s().gridState!.objects.get(id)?.rotation);
      const before = rotation();
      function Asking() {
        useEditorShortcuts({ toggleMenu: () => {} });
        const trigger = useRef<HTMLButtonElement>(null);
        const [open] = useState(true);
        return <>
          <button ref={trigger} type="button">Ask</button>
          {open && <AnchoredConfirm anchor={{ x: 100, y: 100 }} trigger={trigger} title="Delete folder?" cancelLabel="Cancel" confirmLabel="Delete"
            onCancel={() => {}} onConfirm={() => {}} cancelTestId="ask-cancel" />}
        </>;
      }
      const ui = render(<MotionConfig reducedMotion="always"><I18nProvider><Asking /></I18nProvider></MotionConfig>);
      const inside = ui.getByTestId('ask-cancel');
      for (const key of ['Delete', 'Backspace', 'r', 'e']) fireEvent.keyDown(inside, { key });
      fireEvent.keyDown(inside, { key: 'a', ctrlKey: true });
      expect(s().gridState!.objects.has(a.id) && s().gridState!.objects.has(b.id)).toBe(true);
      expect(s().selection).toEqual([{ kind: 'object', id: a.id }]);
      expect(rotation()).toEqual(before);
    });
  });

  describe('surfaces that are away', () => {
    spec('UI-12', 'a folded or leaving assistant offers no control', () => {
      for (const away of ['folded', 'leaving'] as const) {
        const ui = renderWithI18n(<PanelShell {...panelProps({ view: emptyView(), connected: true, now: 0, away, ...VERBS })} />);
        expect(within(ui.container).queryAllByRole('button'), away).toEqual([]);
        ui.unmount();
      }
    });

    spec('UI-12', 'a question portaled out of a hidden owner goes away with it, so Escape passes it over and reaches the state under it', () => {
      s().setAssistantOpen(true);
      const onCancel = vi.fn();
      function Owner({ hidden }: { hidden: boolean }) {
        const trigger = useRef<HTMLButtonElement>(null);
        return <AwayOwner away={hidden}>
          <button ref={trigger} type="button">Ask</button>
          <AnchoredConfirm anchor={{ x: 100, y: 100 }} trigger={trigger} title="Delete folder?" cancelLabel="Cancel" confirmLabel="Delete"
            onCancel={onCancel} onConfirm={() => {}} />
        </AwayOwner>;
      }
      const ui = render(<MotionConfig reducedMotion="always"><I18nProvider><Owner hidden={false} /></I18nProvider></MotionConfig>);
      expect(ui.getByRole('dialog', { name: 'Delete folder?' })).toBeTruthy();
      ui.rerender(<MotionConfig reducedMotion="always"><I18nProvider><Owner hidden /></I18nProvider></MotionConfig>);
      expect(ui.queryByRole('dialog', { name: 'Delete folder?' })).toBeNull();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onCancel).not.toHaveBeenCalled();
      expect(s().assistantOpen).toBe(false);
    });
  });
});

/** A state that stands until backed out of. */
function state(id: string): BackEntry & { standing: boolean } {
  const entry = { id, standing: true, stands: () => entry.standing, back: () => { entry.standing = false; } };
  return entry;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The close watchers the page stood, as the browser holds them. */
let watchers: { onclose: (() => void) | null; destroyed: boolean; destroy(): void }[] = [];
class StandInWatcher {
  onclose: (() => void) | null = null;
  destroyed = false;
  constructor() { watchers.push(this); }
  destroy(): void { this.destroyed = true; }
}
const live = () => watchers.filter((w) => !w.destroyed && w.onclose);
/** Android's back with a close watcher standing: the newest one closes. */
const closeRequest = () => { const w = live().at(-1)!; w.destroyed = true; w.onclose!(); };

let entries: BackEntry[] = [];
let stop = (): void => {};
const stand = (...made: BackEntry[]) => { for (const e of made) { entries.push(e); enterBack(e); } };

describe('Android back', () => {
  beforeEach(() => { watchers = []; entries = []; });
  afterEach(() => {
    stop();
    for (const e of entries) leaveBack(e);
    delete (window as { CloseWatcher?: unknown }).CloseWatcher;
  });

  spec('UI-12', 'with a close watcher, back ends the newest state, and with nothing standing no watcher is left to keep the app', async () => {
    (window as { CloseWatcher?: unknown }).CloseWatcher = StandInWatcher;
    stop = watchBackGesture();
    await settle();
    expect(live()).toHaveLength(0);
    const older = state('older'), newer = state('newer');
    stand(older, newer);
    await settle();
    expect(live()).toHaveLength(1);
    closeRequest();
    await settle();
    expect([older.standing, newer.standing]).toEqual([true, false]);
    expect(live()).toHaveLength(1);
    closeRequest();
    await settle();
    expect(older.standing).toBe(false);
    expect(live()).toHaveLength(0);
  });

  spec('UI-12', 'the close request an Escape press raises backs out of nothing more, and the watcher stands again', async () => {
    (window as { CloseWatcher?: unknown }).CloseWatcher = StandInWatcher;
    stop = watchBackGesture();
    const one = state('one');
    stand(one);
    await settle();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    closeRequest();
    await settle();
    expect(one.standing).toBe(true);
    expect(live()).toHaveLength(1);
  });

  spec('UI-12', 'in an installed app without close watchers, one history entry of the page stands while something does, and back pops it and backs out', async () => {
    window.matchMedia = ((query: string) => ({ matches: query === '(display-mode: standalone)', media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    const start = history.length;
    stop = watchBackGesture();
    const one = state('one');
    stand(one);
    await settle();
    expect(history.length).toBe(start + 1);
    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    history.back();
    await popped;
    await settle();
    expect(one.standing).toBe(false);
    expect(history.state).toBeNull();
    // Something standing again takes one entry again; ended another way, the page takes its entry off.
    const two = state('two');
    stand(two);
    await settle();
    expect((history.state as Record<string, unknown> | null)?.petitBack).toBe(true);
    two.standing = false;
    leaveBack(two);
    await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    await settle();
    expect(history.state).toBeNull();
  });
});
