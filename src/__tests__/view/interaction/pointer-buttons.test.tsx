// @vitest-environment jsdom
/**
 * Mouse-button routing in the shared pointer machine. Left drives the tool (and
 * selection); `MIDDLE` and `RIGHT` are interchangeable navigation buttons, so a mouse
 * whose right button is awkward to drag still reaches the camera. Each is checked
 * against a view that can orbit (the 3D editor) and one that cannot (2D, where the
 * same gesture pans).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { useRef } from 'react';
import { usePointerInteraction } from '../../../view/interaction/use-pointer-interaction';
import { useCameraOnly } from '../../../view/interaction/use-camera-only';
import { setActiveView } from '../../../view/active-view';
import type { ActiveView } from '../../../tools/pointer/runtime';
import type { GestureCamera } from '../../../view/interaction/camera-gestures';
import { ToolType } from '../../../state/editing/vocabulary';
import { useEditorStore } from '../../../state/store';
import { makeState } from '../../_support/map-state';
import { armedEditMode } from '../../_support/store';

/** Where a camera double has been moved: the summed pan, the summed orbit and the zoom factor. */
interface CameraMoves { pan: { x: number; y: number }; orbit: { x: number; y: number }; zoom: number }

function makeCamera(canOrbit: boolean): { camera: GestureCamera; moved: CameraMoves } {
  const moved: CameraMoves = { pan: { x: 0, y: 0 }, orbit: { x: 0, y: 0 }, zoom: 1 };
  const camera = {
    pan: (dx: number, dy: number) => { moved.pan.x += dx; moved.pan.y += dy; },
    zoomStep: () => {},
    zoomBy: (factor: number) => { moved.zoom *= factor; },
    ...(canOrbit ? { orbit: (dx: number, dy: number) => { moved.orbit.x += dx; moved.orbit.y += dy; } } : {}),
  } as unknown as GestureCamera;
  return { camera, moved };
}

function makeView(canOrbit: boolean) {
  const { camera, moved } = makeCamera(canOrbit);
  const noop = () => {};
  const overlay = {
    showGhost: noop, showGhostSpans: noop, clearGhost: noop, showSelection: noop, clearSelection: noop,
    showHover: noop, clearHover: noop, flashCommit: noop, showBuildableRegion: noop, clearBuildableRegion: noop,
  };
  const view = {
    projection: {
      screenToPoint: (sx: number, sy: number) => ({ x: sx / 10, y: sy / 10 }),
      cellToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10, scale: 1 }),
    },
    overlay, camera,
  } as unknown as ActiveView;
  return { view, moved };
}

const still = { x: 0, y: 0 };

function Host() {
  const ref = useRef<HTMLDivElement>(null);
  usePointerInteraction(ref);
  return <div ref={ref} data-testid="canvas" style={{ width: 400, height: 300 }} />;
}

function CameraHost({ camera }: { camera: GestureCamera }) {
  const ref = useRef<HTMLDivElement>(null);
  useCameraOnly(ref, () => camera, true);
  return <div ref={ref} data-testid="camera-preview" />;
}

/** jsdom has no PointerEvent; MouseEvent carries every field the machine reads. */
function pointer(type: string, init: MouseEventInit): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
}

/** The pan-drag key (Space) has no per-event field; the machine reads it from global key events. */
function setPanKeyHeld(held: boolean): void {
  window.dispatchEvent(new KeyboardEvent(held ? 'keydown' : 'keyup', { code: 'Space' }));
}

function mount(): HTMLElement {
  const { getByTestId } = render(<Host />);
  return getByTestId('canvas');
}

/** Press `button`, drag by (dx, dy) past the 3px threshold, release. */
function dragWith(el: HTMLElement, button: number, dx: number, dy: number): void {
  // The held button's bit in the `buttons` mask, which every move of the drag reports.
  const held = button === 1 ? 4 : 2;
  el.dispatchEvent(pointer('pointerdown', { button, buttons: held, clientX: 100, clientY: 100 }));
  window.dispatchEvent(pointer('pointermove', { button, buttons: held, clientX: 100 + dx, clientY: 100 + dy }));
  window.dispatchEvent(pointer('pointerup', { button, clientX: 100 + dx, clientY: 100 + dy }));
}

const MIDDLE = 1, RIGHT = 2;

describe('pointer machine: middle button navigates like right', () => {
  beforeEach(() => {
    useEditorStore.setState({
      gridState: makeState(20, 20), contextMenu: null, selection: [],
      ...armedEditMode({ tool: ToolType.Hand, item: null }),
    });
  });
  afterEach(() => { cleanup(); setActiveView(null); });

  it.each(['2d', '3d', 'preview'] as const)('%s releases text focus on a map press and preserves the draft', (surface) => {
    const { view } = makeView(surface !== '2d');
    setActiveView(view);
    const ui = render(<><textarea defaultValue="Keep this draft" />{surface === 'preview' ? <CameraHost camera={view.camera} /> : <Host />}</>);
    const field = ui.getByRole('textbox') as HTMLTextAreaElement;
    const host = ui.getByTestId(surface === 'preview' ? 'camera-preview' : 'canvas');
    field.focus();
    field.select();
    const event = pointer('pointerdown', { button: 0, clientX: 100, clientY: 100 });
    host.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(field);
    expect(field.value).toBe('Keep this draft');
    window.dispatchEvent(pointer('pointerup', { button: 0, clientX: 100, clientY: 100 }));
  });

  it('keeps text focus while scrolling the map or selecting inside the field', () => {
    const { view } = makeView(false);
    setActiveView(view);
    const ui = render(<><textarea defaultValue="Keep this draft" /><Host /></>);
    const field = ui.getByRole('textbox') as HTMLTextAreaElement;
    field.focus();
    ui.getByTestId('canvas').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 10 }));
    expect(document.activeElement).toBe(field);
    field.dispatchEvent(pointer('pointerdown', { button: 0 }));
    expect(document.activeElement).toBe(field);
  });

  it.each([['middle', MIDDLE], ['right', RIGHT]] as const)('%s-drag orbits a view that can orbit', (_name, button) => {
    const { view, moved } = makeView(true);
    setActiveView(view);
    dragWith(mount(), button, 30, 12);

    expect(moved.orbit).toEqual({ x: 30, y: 12 });
    expect(moved.pan).toEqual(still);
  });

  it.each([['middle', MIDDLE], ['right', RIGHT]] as const)('%s-drag pans a view that cannot orbit', (_name, button) => {
    const { view, moved } = makeView(false);
    setActiveView(view);
    dragWith(mount(), button, 30, 12);

    expect(moved.pan).toEqual({ x: -30, y: -12 });
  });

  it.each([['middle', MIDDLE], ['right', RIGHT]] as const)('%s-tap opens the context menu', (_name, button) => {
    const { view } = makeView(true);
    setActiveView(view);
    const el = mount();
    el.dispatchEvent(pointer('pointerdown', { button, clientX: 55, clientY: 35 }));
    window.dispatchEvent(pointer('pointerup', { button, clientX: 55, clientY: 35 }));

    const menu = useEditorStore.getState().contextMenu;
    // Map point (5.5, 3.5) lies in terrain cell (6, 4), which covers [5.5, 6.5) × [3.5, 4.5).
    expect(menu).toMatchObject({ x: 55, y: 35, target: { kind: 'terrain', x: 6, y: 4 } });
  });

  it('opens no context menu while the tour is running', () => {
    // The tour is not modal, but surfaces at z.contextMenu, far above z.tour, would paint over it,
    // so the store refuses to open them.
    useEditorStore.setState({ tourRunning: true });
    try {
      const { view } = makeView(true);
      setActiveView(view);
      const el = mount();
      el.dispatchEvent(pointer('pointerdown', { button: RIGHT, clientX: 55, clientY: 35 }));
      window.dispatchEvent(pointer('pointerup', { button: RIGHT, clientX: 55, clientY: 35 }));

      expect(useEditorStore.getState().contextMenu).toBeNull();
    } finally {
      useEditorStore.setState({ tourRunning: false });
    }
  });

  it('a drag past the threshold is navigation, not a context menu', () => {
    const { view } = makeView(true);
    setActiveView(view);
    dragWith(mount(), MIDDLE, 40, 0);

    expect(useEditorStore.getState().contextMenu).toBeNull();
  });

  it('leaves the left button on the tool, not the camera', () => {
    const { view, moved } = makeView(true);
    setActiveView(view);
    dragWith(mount(), 0, 30, 12);

    expect(moved.orbit).toEqual(still);
    expect(moved.pan).toEqual(still);
  });

  it('pans a left drag while the pan-drag key is held, even over a tool that would otherwise draw', () => {
    useEditorStore.setState({ ...armedEditMode({ tool: ToolType.TerrainBrush }) });
    const { view, moved } = makeView(true);
    setActiveView(view);
    const el = mount();
    setPanKeyHeld(true);
    try {
      el.dispatchEvent(pointer('pointerdown', { button: 0, buttons: 1, clientX: 100, clientY: 100 }));
      // `buttons: 0` separates the two mappings: only the pan key pans a move with no button held.
      window.dispatchEvent(pointer('pointermove', { button: 0, buttons: 0, clientX: 130, clientY: 112 }));
      window.dispatchEvent(pointer('pointerup', { button: 0, buttons: 0, clientX: 130, clientY: 112 }));
    } finally {
      setPanKeyHeld(false);
    }

    expect(moved.pan).toEqual({ x: -30, y: -12 });
    expect(moved.orbit).toEqual(still);
  });
});

/** A touch point: jsdom's MouseEvent with the fields the touch path reads. */
function finger(type: string, id: number, x: number, y: number): MouseEvent {
  const e = pointer(type, { button: 0, buttons: 1, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerType', { value: 'touch' });
  Object.defineProperty(e, 'pointerId', { value: id });
  return e;
}

describe('camera-only surface: fingers', () => {
  afterEach(cleanup);

  it('slides with one finger and pinches with two, as the editor does', () => {
    const { camera, moved } = makeCamera(false);
    const el = render(<CameraHost camera={camera} />).getByTestId('camera-preview');
    el.dispatchEvent(finger('pointerdown', 1, 100, 100));
    window.dispatchEvent(finger('pointermove', 1, 110, 104));
    expect(moved.pan).not.toEqual(still);
    expect(moved.zoom).toBe(1);

    el.dispatchEvent(finger('pointerdown', 2, 200, 100));
    window.dispatchEvent(finger('pointermove', 2, 240, 100));
    expect(moved.zoom, 'spreading two fingers zooms in').toBeGreaterThan(1);
    window.dispatchEvent(finger('pointerup', 2, 240, 100));
    window.dispatchEvent(finger('pointerup', 1, 110, 104));
  });
});
