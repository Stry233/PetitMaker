/**
 * The pointer taken by an element (the browser's pointer lock): the cursor leaves the screen and
 * the mouse reports only how far it moved, until Escape, the page or the element gives it back.
 */

import { SUPPORTS_POINTER_LOCK } from '../build/edition';

/** Whether an element can be given the pointer at all: the edition allows it and the browser has it. */
export function canTakePointer(): boolean {
  return SUPPORTS_POINTER_LOCK && typeof Element !== 'undefined' && typeof Element.prototype.requestPointerLock === 'function';
}

/** Whether `el` holds the pointer, or anything does where no element is named. */
export function pointerTaken(el?: Element): boolean {
  if (typeof document === 'undefined') return false;
  return el ? document.pointerLockElement === el : document.pointerLockElement !== null;
}

/** Asks the browser to give `el` the pointer. It may refuse (no press came first, the page is not
 *  in front), and a refusal leaves the pointer free. */
export function takePointer(el: HTMLElement): void {
  // The edition's switch stands in this guard itself, so a build without it carries no call for one.
  if (!SUPPORTS_POINTER_LOCK || !canTakePointer()) return;
  try {
    void Promise.resolve(el.requestPointerLock()).catch(() => {});
  } catch {
    // An engine that throws instead of rejecting refuses the same way.
  }
}

export function releasePointer(): void {
  if (pointerTaken()) document.exitPointerLock();
}

/** Calls `listener` whenever the pointer is taken or given back; returns the unsubscribe. */
export function onPointerTakenChange(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('pointerlockchange', listener);
  return () => document.removeEventListener('pointerlockchange', listener);
}
