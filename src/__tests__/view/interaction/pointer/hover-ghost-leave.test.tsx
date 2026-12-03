// @vitest-environment jsdom
/**
 * The idle placement ghost stays while the mouse is over the map and goes when it leaves. A browser
 * can report a leave the pointer never made (a window-level mouse exit with the cursor still on the
 * map), and a cancel of a hovering mouse that holds no press; neither may take the ghost down, or it
 * shows only between one move and the next such event. Both map views mount a pointer machine, and
 * the hidden view's machine must not take the shown view's ghost down either. Driven through the
 * real handlers and `ToolManager`, as `camera-pan-resample.test.tsx` is.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { useRef } from 'react';
import { usePointerInteraction } from '../../../../view/interaction/use-pointer-interaction';
import { registerToolManager, setActiveView } from '../../../../view/active-view';
import type { ActiveView } from '../../../../tools/pointer/runtime';
import { ToolType } from '../../../../state/editing/vocabulary';
import { useEditorStore } from '../../../../state/store';
import { createDefaultRegistry } from '../../../../rules/index';
import { ToolManager } from '../../../../tools/pointer/runtime/tool-manager';
import { makeStubView } from '../../../_support/tool-manager';
import { makeState } from '../../../_support/map-state';
import { setStoreState, armedEditMode } from '../../../_support/store';
import { createExecutor } from '../../../../state/executor';
import { editorToolWiring } from '../../../../editor/session/tool-wiring';

const ARMED = 'tree-apple';

function makeView() {
  const overlay = {
    showGhost: vi.fn(), showGhostSpans: vi.fn(), clearGhost: vi.fn(),
    showSelection: vi.fn(), clearSelection: vi.fn(),
    showHover: vi.fn(), clearHover: vi.fn(), flashCommit: vi.fn(),
    showBuildableRegion: vi.fn(), clearBuildableRegion: vi.fn(),
    showBand: vi.fn(), clearBand: vi.fn(), showPlacementGhost: vi.fn(),
  };
  const view = {
    projection: {
      screenToPoint: (sx: number, sy: number) => ({ x: sx / 10, y: sy / 10 }),
      cellToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10, scale: 1 }),
    },
    overlay,
    camera: { pan: vi.fn(), zoomStep: vi.fn(), zoomBy: vi.fn() },
    plopObject: vi.fn(),
  } as unknown as ActiveView;
  return { view, overlay };
}

function Host({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  usePointerInteraction(ref);
  return <div ref={ref} data-testid={id} />;
}

/** jsdom has no PointerEvent; a MouseEvent with the pointer fields carries every field the machine reads. */
function pointer(type: string, init: MouseEventInit & { pointerType?: string }): MouseEvent {
  const e = new MouseEvent(type, { bubbles: type !== 'pointerleave', cancelable: true, ...init });
  Object.defineProperty(e, 'pointerType', { value: init.pointerType ?? 'mouse' });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  return e;
}

let overlay: ReturnType<typeof makeView>['overlay'];
let shown: HTMLElement;
let hidden: HTMLElement;
let toolbar: HTMLElement;
/** What `document.elementFromPoint` answers: the element the test puts under the point. */
let under: Element | null;

function armPlacer(): void {
  const gs = makeState(20, 20);
  const executor = createExecutor(gs, createDefaultRegistry(), useEditorStore.getState().eventBus);
  const tm = new ToolManager(makeStubView(), executor, gs, editorToolWiring());
  const made = makeView();
  overlay = made.overlay;
  setActiveView(made.view);
  registerToolManager(tm);
  tm.setActiveTool(ToolType.ObjectPlacer);
  setStoreState({
    gridState: gs, commandExecutor: executor, selection: [], selectingRegion: false, contextMenu: null,
    ...armedEditMode({ tool: ToolType.ObjectPlacer, item: ARMED }),
  });
}

/** A hover over the shown map at (x, y); the ghost's calls are then cleared, so a test reads only what follows. */
function hoverShown(x = 55, y = 55): void {
  under = shown;
  shown.dispatchEvent(pointer('pointermove', { buttons: 0, clientX: x, clientY: y }));
  expect(overlay.showPlacementGhost).toHaveBeenCalled();
  overlay.showPlacementGhost.mockClear();
  overlay.clearGhost.mockClear();
  overlay.clearHover.mockClear();
}

beforeEach(() => {
  // Both map views mount a machine, as `ui/app/MapViews.tsx` does; the toolbar stands beside them.
  const r = render(<><Host id="shown" /><Host id="hidden" /><div data-testid="toolbar" /></>);
  shown = r.getByTestId('shown');
  hidden = r.getByTestId('hidden');
  toolbar = r.getByTestId('toolbar');
  under = null;
  document.elementFromPoint = () => under;
  armPlacer();
});

afterEach(() => {
  cleanup();
  setActiveView(null);
  registerToolManager(null);
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
});

describe('a leave the pointer never made', () => {
  it('keeps the ghost when the leave has nowhere to go and its point still lands on the map', () => {
    hoverShown();
    shown.dispatchEvent(pointer('pointerleave', { clientX: 55, clientY: 55 }));
    expect(overlay.clearGhost).not.toHaveBeenCalled();
    expect(overlay.clearHover).not.toHaveBeenCalled();
  });

  it('still follows the pointer after the leave it ignored', () => {
    hoverShown();
    shown.dispatchEvent(pointer('pointerleave', { clientX: 55, clientY: 55 }));
    shown.dispatchEvent(pointer('pointermove', { buttons: 0, clientX: 95, clientY: 95 }));
    expect(overlay.showPlacementGhost).toHaveBeenCalled();
  });
});

describe('a leave the pointer made', () => {
  it('takes the ghost down when the pointer moves onto the toolbar', () => {
    hoverShown();
    under = toolbar;
    shown.dispatchEvent(pointer('pointerleave', { clientX: 55, clientY: 5, relatedTarget: toolbar }));
    expect(overlay.clearGhost).toHaveBeenCalled();
  });

  it('takes the ghost down when the pointer leaves the window through its edge', () => {
    hoverShown(1015, 300);
    // The exit reports a point past the edge, whatever the last element under the pointer was.
    shown.dispatchEvent(pointer('pointerleave', { clientX: window.innerWidth + 2, clientY: 300 }));
    expect(overlay.clearGhost).toHaveBeenCalled();
  });

  it('takes the ghost down when the leave has nowhere to go and its point lands off the map', () => {
    hoverShown();
    under = toolbar;
    shown.dispatchEvent(pointer('pointerleave', { clientX: 55, clientY: 5 }));
    expect(overlay.clearGhost).toHaveBeenCalled();
  });

  it('takes the ghost down when nothing can say what is under the point', () => {
    hoverShown();
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    shown.dispatchEvent(pointer('pointerleave', { clientX: 55, clientY: 55 }));
    expect(overlay.clearGhost).toHaveBeenCalled();
  });
});

describe('a pointer cancel', () => {
  it('leaves the ghost of a hovering mouse that holds no press', () => {
    hoverShown();
    window.dispatchEvent(pointer('pointercancel', { buttons: 0, clientX: 55, clientY: 55 }));
    expect(overlay.clearGhost).not.toHaveBeenCalled();
  });

  it('still takes back a press the mouse holds', () => {
    hoverShown();
    shown.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 55, clientY: 55 }));
    overlay.clearGhost.mockClear();
    window.dispatchEvent(pointer('pointercancel', { buttons: 0, clientX: 55, clientY: 55 }));
    expect(overlay.clearGhost).toHaveBeenCalled();
  });
});

describe('the hidden map view', () => {
  it('leaves the shown view ghost alone on a leave of its own host, which the pointer never reached', () => {
    hoverShown();
    hidden.dispatchEvent(pointer('pointerleave', { clientX: 55, clientY: 55 }));
    expect(overlay.clearGhost).not.toHaveBeenCalled();
  });
});
