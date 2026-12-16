import { useEffect } from 'react';
import { useEditorStore } from '../../../state/store';
import { publishCursorPreference } from '../../design/cursors/cursor-vars';

/** Writes the DOM cursors at the store's system-cursors preference (`design/cursors/cursor-vars.ts`). */
export function publishStoredCursorPreference(): void {
  publishCursorPreference(useEditorStore.getState().systemCursors);
}

/**
 * Mount once near the app root. `main` also publishes before the first render, so the first paint is
 * already correct; this covers a React tree mounted without that entry point (tests, isolated
 * harnesses) and republishes when the user flips the preference.
 */
export function useCursorVars(): void {
  const systemCursors = useEditorStore((s) => s.systemCursors);
  useEffect(() => {
    publishStoredCursorPreference();
  }, [systemCursors]);
}
