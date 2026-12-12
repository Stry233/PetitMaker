/**
 * Where the pointer machine listens. Its host hears the press, the leave, the wheel and the two
 * clicks it suppresses; the window hears every move, release and cancel, so a gesture goes on past
 * the host's edge, and the lost focus; the map's wheel sink (`map-wheel.ts`) hears the wheel a
 * control riding on the map forwards; and the editor's bus says when the viewport moved.
 */
import type { EventBus } from '../../../core/commands/event-bus';
import type { EditorEvents } from '../../../state/editing/events';
import { setMapWheelSink } from '../map-wheel';

/** The machine's handlers, each named by what it hears. */
interface MachineListeners {
  pointerDown(e: PointerEvent): void;
  pointerLeave(e: PointerEvent): void;
  pointerMove(e: PointerEvent): void;
  pointerUp(e: PointerEvent): void;
  pointerCancel(e: PointerEvent): void;
  wheel(e: WheelEvent): void;
  /** A wheel event a control riding on the map did not use. */
  forwardedWheel(e: WheelEvent): void;
  contextMenu(e: MouseEvent): void;
  auxClick(e: MouseEvent): void;
  windowBlur(): void;
  viewportChanged(): void;
}

/** Registers `on` for the machine mounted on `host`; returns the removal of every registration. */
export function bindMachineListeners(host: HTMLElement, eventBus: EventBus<EditorEvents>, on: MachineListeners): () => void {
  const { pointerDown, pointerLeave, pointerMove, pointerUp, pointerCancel, wheel, forwardedWheel, contextMenu, auxClick, windowBlur, viewportChanged } = on;
  host.addEventListener('pointerdown', pointerDown);
  host.addEventListener('pointerleave', pointerLeave);
  window.addEventListener('pointermove', pointerMove);
  window.addEventListener('pointerup', pointerUp);
  window.addEventListener('pointercancel', pointerCancel);
  // The wheel handler keeps the page from scrolling, which a passive listener cannot.
  host.addEventListener('wheel', wheel, { passive: false });
  const releaseWheelSink = setMapWheelSink(forwardedWheel);
  host.addEventListener('contextmenu', contextMenu);
  host.addEventListener('auxclick', auxClick);
  window.addEventListener('blur', windowBlur);
  eventBus.on('viewport-changed', viewportChanged);
  return () => {
    host.removeEventListener('pointerdown', pointerDown);
    host.removeEventListener('pointerleave', pointerLeave);
    window.removeEventListener('pointermove', pointerMove);
    window.removeEventListener('pointerup', pointerUp);
    window.removeEventListener('pointercancel', pointerCancel);
    host.removeEventListener('wheel', wheel);
    releaseWheelSink();
    host.removeEventListener('contextmenu', contextMenu);
    host.removeEventListener('auxclick', auxClick);
    window.removeEventListener('blur', windowBlur);
    eventBus.off('viewport-changed', viewportChanged);
  };
}
