import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { focusableWithin } from '../primitives/surface/surface-scope';

/** A control as its view can find it again: its place among the view's controls and what it says. */
interface Opener { nth: number; says: string }

const says = (el: Element): string => el.getAttribute('aria-label') ?? el.textContent ?? '';

/**
 * Keeps the keyboard's place when a record opens or closes in the body. `showing` names the body's
 * view and `record` says it is one (a process, a helper's record, an opened past job). The returned
 * callback is told when a view has arrived: arriving in a record, focus goes to its first control;
 * back in a view a record was opened from, to the control that opened it, or to the view's first
 * where that one is gone. Focus that stands in a text field, or outside the panel, is left where it is.
 */
export function useRecordFocus(panel: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>, showing: string, record: boolean): () => void {
  const openers = useRef(new Map<string, Opener>());
  const was = useRef({ showing, record, within: false });
  const now = useRef({ showing, record });
  now.current = { showing, record };
  // Runs while the view that is left still stands, so the control that was pressed can be read.
  useLayoutEffect(() => {
    const left = was.current;
    if (left.showing === showing) return;
    const active = document.activeElement;
    const root = body.current;
    if (root && active instanceof HTMLElement && root.contains(active)) {
      openers.current.set(left.showing, { nth: focusableWithin(root).indexOf(active), says: says(active) });
    }
    was.current = { showing, record, within: panel.current?.contains(active) === true };
  }, [showing, record, panel, body]);
  const left = useRef(record);
  return useCallback(() => {
    const arrived = now.current;
    const fromRecord = left.current;
    left.current = arrived.record;
    const root = body.current;
    const opener = openers.current.get(arrived.showing);
    openers.current.delete(arrived.showing);
    if (!root || (!arrived.record && !fromRecord)) return;
    const active = document.activeElement;
    // Focus that went with the view it stood in has fallen to the page.
    const lost = active === null || active === document.body;
    if (!lost && (!was.current.within || active.matches('input, textarea, [contenteditable="true"]'))) return;
    const controls = focusableWithin(root);
    const back = opener ? controls[opener.nth] : undefined;
    (back && opener && says(back) === opener.says ? back : controls[0])?.focus();
  }, [body]);
}
