/**
 * Publishes the DOM cursors to CSS, as custom properties on `<html>`, at the system-cursors
 * preference; the session publishes the store's (`session/root/cursor-preference.ts`), and the canvas
 * controller hears the same preference from the store.
 *
 * One writer stamps the root element, and everything downstream reads it through plain CSS, so no
 * component subscribes and nothing re-renders when the values change. The values are zoom-independent by construction — the cursors are SVGs drawn
 * at their intrinsic size, and no engine scales a cursor's drawn size by CSS zoom (verified by
 * probe on every engine) — so nothing here tracks the chrome or frame zoom.
 *
 * The properties are the contract in `cursor-spec`'s DOM_CURSORS; `ui/design/styles`'s `cursors` tokens
 * and the global rules in `cursors.css` are the readers.
 */
import { createContext, useContext } from 'react';
import { cursorCss } from '../../../assets/cursors/cursor-css';
import { DOM_CURSORS, type CursorId, type DomCursorId } from '../../../assets/cursors/cursor-spec';

/** Write the custom properties at preference `system`. Idempotent, and safe to call before React
 *  mounts; a flip changes what every id resolves to without changing their inputs, so they are
 *  written again. */
export function publishCursorPreference(system: boolean, root: HTMLElement | null = typeof document === 'undefined' ? null : document.documentElement): void {
  if (!root) return;
  for (const id of Object.keys(DOM_CURSORS) as DomCursorId[]) {
    root.style.setProperty(DOM_CURSORS[id], cursorCss(id, { system }));
  }
}

/** Whether the system cursors stand in for the painted set, provided by the app root; a subtree
 *  mounted without it draws the painted set. */
const SystemCursorsContext = createContext<boolean>(false);

export const SystemCursorsProvider = SystemCursorsContext.Provider;

/**
 * `cursorCss` for a component that renders a cursor value into its own inline style.
 *
 * The component reads the preference from its provider, so the change that re-renders it hands the
 * fresh value straight in.
 */
export function useCursorCss(id: CursorId, opts: { forbidden?: boolean } = {}): string {
  const system = useContext(SystemCursorsContext);
  return cursorCss(id, { ...opts, system });
}
