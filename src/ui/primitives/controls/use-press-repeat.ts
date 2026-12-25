/*
 * Press and hold to repeat.
 *
 * For a stepper and nothing else: a control whose action means something again when it is done
 * again, so holding it is a shorter way of pressing it several times. A toggle must never take it,
 * since a held toggle flips back and forth, and an idempotent action gains nothing from it.
 */
import { useEffect, useRef } from 'react';
import { timingFor } from '../../../platform/input/gesture-timing';

/** The action of one press or one repeat; `repeated` is true for a repeat. Answering false ends the
 *  press: a step with nothing left to do starts or continues no repeat. */
type RepeatedAction = (repeated: boolean) => boolean | void;

interface PressRepeatHandlers {
  onPointerDown: (e: { button: number; pointerType: string }) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onClick: (e: { detail: number }) => void;
}

/**
 * Fires `action` on a primary press, then, once the press has held for the gesture hold
 * (`GESTURE_TIMING`'s `holdMs`), again every `intervalMs` until it lifts, leaves, is cancelled or the
 * action answers false. A click with no pointer behind it (a key, assistive technology) fires once;
 * a pointer's own click is the press already acted on.
 */
export function usePressRepeat(action: RepeatedAction, intervalMs: number): PressRepeatHandlers {
  // The timers read the latest action, not the one of the render that started them.
  const actionRef = useRef(action);
  actionRef.current = action;
  const timer = useRef<number | undefined>(undefined);
  const stop = () => { window.clearTimeout(timer.current); timer.current = undefined; };
  useEffect(() => stop, []);

  const onPointerDown = (e: { button: number; pointerType: string }) => {
    if (e.button > 0) return;
    stop();
    if (actionRef.current(false) === false) return;
    const again = () => { timer.current = actionRef.current(true) === false ? undefined : window.setTimeout(again, intervalMs); };
    timer.current = window.setTimeout(again, timingFor(e).holdMs);
  };
  const onClick = (e: { detail: number }) => { if (e.detail === 0) actionRef.current(false); };
  return { onPointerDown, onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onClick };
}
