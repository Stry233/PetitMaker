/*
 * A radio group's keys: one tab stop, the checked option, and the arrows choosing the next or the
 * previous option and taking the focus to it, round from either end.
 */
import { useRef, type KeyboardEvent } from 'react';
import { stepIn, type CycleStep } from '../../../core/base/cycle';

/** What one option of the group spreads on its button. */
interface RadioKeys {
  ref: (el: HTMLElement | null) => void;
  tabIndex: 0 | -1;
  onKeyDown: (e: KeyboardEvent) => void;
}

/** Arrow Right and Down step forward, Left and Up back; any other key is left to the option. */
function arrowStep(key: string): CycleStep | 0 {
  return key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
}

/** The keys of a group of `values` with `value` checked, choosing through `onChange`; a group with no
 *  checked option takes the focus at its first. */
export function useRadioKeys<T>(values: readonly T[], value: T, onChange: (next: T) => void): (option: T) => RadioKeys {
  const buttons = useRef(new Map<T, HTMLElement>());
  const stop = values.includes(value) ? value : values[0];
  return (option) => ({
    ref: (el) => { if (el) buttons.current.set(option, el); else buttons.current.delete(option); },
    tabIndex: option === stop ? 0 : -1,
    onKeyDown: (e) => {
      const step = arrowStep(e.key);
      if (!step) return;
      e.preventDefault();
      const next = stepIn(values, option, step);
      onChange(next);
      buttons.current.get(next)?.focus();
    },
  });
}
