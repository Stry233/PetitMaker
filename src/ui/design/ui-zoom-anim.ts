/**
 * The application-layer tween for the UI zoom. The store's `uiZoom` is the persisted target, written
 * once per user action; the session hands each new target here (`session/root/stored-facts.tsx`) and the app root
 * provides it to renders (`SettledUiZoomProvider`, read through `useSettledUiZoom`), while the
 * per-frame writers (`scale.tsx:onLiveScale`) read the live value this module eases toward it, so
 * slider, keyboard and Ctrl+/- ease identically.
 *
 * One rAF loop follows the target exponentially with the `ui.zoom.follow` time constant, measured in
 * elapsed time so it moves at one speed at any refresh rate. It always chases the current target from
 * the current value, so a retarget never restarts a front-loaded ease. Reduced motion snaps. The loop
 * stays unrounded: rounding the live value each frame would stall it short of the target.
 */
import { createContext, useContext } from 'react';
import { motionValue, type MotionValue } from 'framer-motion';
import { useUiPreviewPose } from './preview';
import { isMotionReduced } from '../../platform/channels/motion-state';
import { createSignal } from '../../core/base/signal';
import { followToward, frameDt } from './motion';

/** Below this distance from the target the follow lands on it. */
const SETTLE_EPSILON = 0.005;

/** The live UI zoom, equal to the target at rest; written once per frame of the follow. A page
 *  without the session's wiring stands at 1. */
export const uiZoomLive: MotionValue<number> = motionValue(1);

let target = uiZoomLive.get();
let raf = 0;
let lastFrameAt: number | undefined;
/** The follow in flight, from the value it last retargeted at to its target, or null at rest. */
const follow = createSignal<{ from: number; to: number } | null>(null);

function settle(): void {
  if (raf !== 0) { cancelAnimationFrame(raf); raf = 0; }
  lastFrameAt = undefined;
  if (follow.get() !== null) follow.emit(null);
}

function tick(now: number): void {
  const dt = frameDt(lastFrameAt, now);
  lastFrameAt = now;
  const next = followToward(uiZoomLive.get(), target, dt, 'ui.zoom.follow');
  if (Math.abs(target - next) < SETTLE_EPSILON) {
    raf = 0;
    uiZoomLive.set(target);
    settle();
    return;
  }
  uiZoomLive.set(next);
  raf = requestAnimationFrame(tick);
}

/** Eases the live UI zoom toward `next`, the store's new target. */
export function retargetUiZoom(next: number): void {
  target = next;
  if (isMotionReduced() || uiZoomLive.get() === target) {
    uiZoomLive.set(target);
    settle();
    return;
  }
  follow.emit({ from: uiZoomLive.get(), to: target });
  if (raf === 0) raf = requestAnimationFrame(tick);
}

/** Takes `next` as the target without moving the live value: the scale an input-mode switch or a turn
 *  of the screen brings does not glide but lands with that commit (`landUiZoom`), which the chrome's
 *  morph carries, so the live value stays where it stood until the commit has been measured. */
export function holdUiZoomTarget(next: number): void {
  target = next;
  if (raf !== 0) settle();
}

/** Lands the live UI zoom on its target at once, in the commit that switches the input mode or the
 *  arrangement (`input-mode.tsx`); a no-op when it already stands there. */
export function landUiZoom(): void {
  if (uiZoomLive.get() !== target) uiZoomLive.jump(target);
  settle();
}

/** Stands the live UI zoom and its target at `at` with no follow in flight: the session's start, and a
 *  test's reset. */
export function seatUiZoom(at: number): void {
  target = at;
  uiZoomLive.jump(at);
  settle();
}

/** The follow in flight, or null at rest. */
export function uiZoomSpan(): { from: number; to: number } | null {
  return follow.get();
}

/** Calls `tell` when the follow starts, retargets or settles. */
export function onUiZoomSpan(tell: () => void): () => void {
  return follow.subscribe(() => tell());
}

/** The UI zoom a pictured subtree draws at unless its pose names one, so a reader rescaling the live
 *  interface leaves a picture still. */
export const PICTURED_UI_ZOOM = 1;

/** The store's UI zoom, provided by the app root; a subtree mounted without it stands at 1. */
const SettledUiZoomContext = createContext<number>(1);

export const SettledUiZoomProvider = SettledUiZoomContext.Provider;

/** The UI zoom a render lays out for: the target, never a frame of the follow. A pictured shell holds
 *  `PICTURED_UI_ZOOM` instead: a figure is laid out for its posed window, not for the reader's UI-scale
 *  setting, so its picture does not move when the live interface is rescaled. */
export function useSettledUiZoom(): number {
  const zoom = useContext(SettledUiZoomContext);
  const pose = useUiPreviewPose();
  return pose ? (pose.uiZoom ?? PICTURED_UI_ZOOM) : zoom;
}
