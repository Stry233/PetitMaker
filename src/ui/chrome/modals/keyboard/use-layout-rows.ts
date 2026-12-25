import { useEffect, useMemo, useState } from 'react';
import { watchKeyboardLayout, type KeyboardLayout } from '../../../../platform/input/keyboard-layout';
import { KEY_ROWS, relabelKeys, type KeyDef } from './layout';

/** The board's main block labelled by the system layout while the window is open, re-read as the
 *  layout may change (`watchKeyboardLayout`); the US block until and unless the browser reports one. */
export function useLayoutRows(): KeyDef[][] {
  const [layout, setLayout] = useState<KeyboardLayout | null>(null);
  useEffect(() => watchKeyboardLayout((next) => setLayout((now) => (sameLayout(now, next) ? now : next))), []);
  return useMemo(() => relabelKeys(KEY_ROWS, layout), [layout]);
}

function sameLayout(a: KeyboardLayout | null, b: KeyboardLayout | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const [code, char] of a) if (b.get(code) !== char) return false;
  return true;
}
