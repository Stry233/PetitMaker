/**
 * What gestures hand to the layers above the view: the two-finger tap's action, which the editor
 * registers, and the long presses under way (a finger's on the map or on a control a hold lifts, a
 * mouse's on the map where a hold arms the band), which the interface draws as a ring filling at
 * each press, a mouse's only once the press has outlasted a click. Each press owns its ring, so one press never removes another's.
 * A selection band or a brush's figure being dragged hands up its size, which the interface writes
 * beside the pointer.
 */
import { createSignal } from '../../../core/base/signal';
import type { GestureTiming } from '../../../platform/input/gesture-timing';

let twoFingerTap: (() => void) | null = null;

/** Registers what a two-finger tap on the map does; null for nothing. */
export function setTwoFingerTapHandler(fn: (() => void) | null): void {
  twoFingerTap = fn;
}

/** A two-finger tap landed on the map. */
export function runTwoFingerTap(): void {
  twoFingerTap?.();
}

/** Where a held press stands: `map`, a press on the map whose hold opens a menu or arms the band,
 *  ringed around the finger or the pointer under the chrome; `control`, a press on a control whose
 *  hold lifts it, ringed above the finger over every surface. */
type HoldPlace = 'map' | 'control';

/** A still press whose hold acts: where it landed, in layout px, where it stands, how long its ring
 *  has to fill before the hold acts, in ms, and a fresh `id` per press. */
export interface HoldPress { x: number; y: number; place: HoldPlace; fillMs: number; id: number }

const NONE: readonly HoldPress[] = [];
const holding = createSignal<readonly HoldPress[]>(NONE);
let presses = 0;

/** The presses whose ring has not shown yet, by id, each with the timer that shows it. */
const waiting = new Map<number, ReturnType<typeof setTimeout>>();

/** A press that acts once held started at `at`, in layout px, under `timing`: its ring shows once the
 *  press has outlasted the timing's wait. Returns the press's `id`. */
export function showHoldPress(at: { x: number; y: number }, timing: Pick<GestureTiming, 'holdMs' | 'holdRingAfterMs'>, place: HoldPlace = 'map'): number {
  presses += 1;
  const id = presses;
  const show = (): void => {
    waiting.delete(id);
    holding.emit([...holding.get(), { x: at.x, y: at.y, place, fillMs: timing.holdMs - timing.holdRingAfterMs, id }]);
  };
  if (timing.holdRingAfterMs > 0) waiting.set(id, setTimeout(show, timing.holdRingAfterMs));
  else show();
  return id;
}

/** Press `id` resolved, moved or lifted: its ring goes or never shows, and every other press keeps its own. */
export function clearHoldPress(id: number): void {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  const now = holding.get();
  if (now.some((p) => p.id === id)) holding.emit(now.filter((p) => p.id !== id));
}

/** The presses being held, oldest first. */
export function holdPresses(): readonly HoldPress[] {
  return holding.get();
}

export function onHoldPressChange(listener: () => void): () => void {
  return holding.subscribe(listener);
}

/** What is being dragged out, a selection band or a brush's line, rectangle or circle: the pointer,
 *  in layout px, and its width and height in cells. */
interface DragSize { x: number; y: number; w: number; h: number }

const dragged = createSignal<DragSize | null>(null);

/** What is dragged to the pointer at (`x`, `y`) covers `w` by `h` cells; null once it ends. */
export function showDragSize(size: DragSize | null): void {
  if (size || dragged.get()) dragged.emit(size);
}

/** The size being dragged, or null with none. */
export function dragSize(): DragSize | null {
  return dragged.get();
}

export function onDragSizeChange(listener: () => void): () => void {
  return dragged.subscribe(listener);
}
