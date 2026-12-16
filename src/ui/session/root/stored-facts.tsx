/**
 * The store's facts that design hooks and primitives read without the store: the UI zoom's target,
 * which drives the live follow (`design/ui-zoom-anim.ts`) and is provided to renders, whether the
 * locale's script fills its em, which the weights read (`design/scale.tsx:useDenseScript`), and the
 * system-cursors preference (`design/cursors/cursor-vars.ts:useCursorCss`).
 */
import type { ReactNode } from 'react';
import { useEditorStore } from '../../../state/store';
import { useLocale } from '../../../i18n/context';
import { holdUiZoomTarget, retargetUiZoom, seatUiZoom, SettledUiZoomProvider } from '../../design/ui-zoom-anim';
import { DenseScriptProvider } from '../../design/scale';
import { isDenseScript } from '../../design/text-weight';
import { SystemCursorsProvider } from '../../design/cursors/cursor-vars';

// The store's uiZoom is the only source of a new target, from any caller (slider release, keyboard,
// reset, Ctrl+/-): one subscription drives every consumer in lockstep. The scale an input-mode switch
// or a turn of the screen brings does not glide: it lands with that commit (`landUiZoom`).
seatUiZoom(useEditorStore.getState().uiZoom);
useEditorStore.subscribe((state, prev) => {
  if (state.inputMode !== prev.inputMode || state.layoutShape !== prev.layoutShape) {
    holdUiZoomTarget(state.uiZoom);
    return;
  }
  if (state.uiZoom !== prev.uiZoom) retargetUiZoom(state.uiZoom);
});

/** Provides the store's UI zoom, the locale's script density and the cursor preference to everything
 *  inside. Mount once, at the app root; `children` keep their identity, so a change re-renders only
 *  the readers. */
export function StoredFactsProvider({ children }: { children: ReactNode }) {
  const uiZoom = useEditorStore((s) => s.uiZoom);
  const dense = isDenseScript(useLocale());
  const systemCursors = useEditorStore((s) => s.systemCursors);
  return (
    <SettledUiZoomProvider value={uiZoom}>
      <DenseScriptProvider value={dense}>
        <SystemCursorsProvider value={systemCursors}>{children}</SystemCursorsProvider>
      </DenseScriptProvider>
    </SettledUiZoomProvider>
  );
}

/** Test-only: stands the live UI zoom on the store's, with no follow in flight. */
export function __resetUiZoomAnim(): void {
  seatUiZoom(useEditorStore.getState().uiZoom);
}
