/**
 * The pointer in a walking view of the 3D map (`ViewCamera.walk`), as the machine's own unit: a
 * mouse's press takes the pointer for the machine's host, after which the mouse's travel looks
 * round with no button held; a finger held still aims a teleport, which follows it and goes where
 * it lifts. The pointer is given back when it is asked for, when the view stops walking the map
 * and when a window opens, and is never taken under one.
 */
import { anyOverlayOpen, onOverlayChange } from '../../../platform/channels/overlay-state';
import { canTakePointer, onPointerTakenChange, pointerTaken, releasePointer, takePointer } from '../../../platform/input/pointer-lock';
import type { WalkVerbs } from '../../../tools/pointer/runtime';

export class WalkPointer {
  /** The finger whose hold aims a teleport, null with none. */
  finger: number | null = null;
  private readonly stops: Array<() => void>;

  /** `walk` gives the walking view's verbs, or undefined while the view on screen walks nothing. */
  constructor(private readonly host: HTMLElement, private readonly walk: () => WalkVerbs | undefined) {
    const onMouse = (e: MouseEvent): void => { if (this.taken) this.walk()?.look(e.movementX, e.movementY); };
    const onTaken = (): void => {
      // A pointer given back by the browser (Escape, another window) lets an aimed teleport go.
      if (!this.taken) this.walk()?.aimEnd(false);
    };
    document.addEventListener('mousemove', onMouse);
    this.stops = [
      () => document.removeEventListener('mousemove', onMouse),
      onPointerTakenChange(onTaken),
      onOverlayChange((open) => { if (open) this.release(); }),
    ];
  }

  /** Whether a press here would take the pointer: the view walks, and the edition and the browser allow it. */
  get takes(): boolean {
    return !!this.walk() && canTakePointer() && !anyOverlayOpen();
  }

  get taken(): boolean {
    return pointerTaken(this.host);
  }

  take(): void {
    if (this.takes) takePointer(this.host);
  }

  release(): void {
    if (this.taken) releasePointer();
  }

  /** The view stopped walking the map: the pointer is given back and a finger's aim let go. */
  letGo(): void {
    this.release();
    this.endAim(false);
  }

  /** A finger held still at `at` aims a teleport there. */
  aim(pointerId: number, at: { x: number; y: number }): void {
    const walk = this.walk();
    if (!walk) return;
    this.finger = pointerId;
    walk.aimAt(at.x, at.y);
  }

  /** The aiming finger moved: the aim follows. Returns whether the move was the aim's. */
  aimMove(pointerId: number, at: { x: number; y: number }): boolean {
    if (this.finger !== pointerId) return false;
    this.walk()?.aimAt(at.x, at.y);
    return true;
  }

  /** The aiming finger lifted (`go`) or its press was taken back. Returns whether a finger was aiming. */
  endAim(go: boolean, pointerId: number | null = this.finger): boolean {
    if (this.finger === null || this.finger !== pointerId) return false;
    this.finger = null;
    this.walk()?.aimEnd(go);
    return true;
  }

  stop(): void {
    this.letGo();
    for (const stop of this.stops) stop();
  }
}
