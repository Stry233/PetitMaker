/**
 * The bodies a mode's tile and the build keys open by: `setMode`, under a mode's tile and its key,
 * and `openBuildSurface`, under a build tool's key.
 */
import { contentTypeOf, designModeArming, isAnnotating, isContentMode, modeOpenIn, type BuildMode } from '../../state/editing/edit-mode';
import type { DesignMode } from '../../state/editing/vocabulary';
import { useEditorStore } from '../../state/store';
import { showNotesForEditing } from '../editing/annotation-edit';

/**
 * A build-tool key's design mode on the surface in force: the mode's own terrain surface, or the
 * store's `contentType` surface where none is up. The notes bar has its own cells, so a terrain tool
 * key pressed there leaves the notes alone; a planet session has no road surface, so a tool key
 * there opens the mountain one.
 */
export function openBuildSurface(design: DesignMode): void {
  const s = useEditorStore.getState();
  if (isAnnotating(s)) return;
  const wanted = isContentMode(s.editMode.mode) ? s.editMode.mode : contentTypeOf(s);
  if (s.repairSession?.phase === 'hand') return;
  const surface = modeOpenIn(s.planetSession, wanted) ? wanted : 'mountain';
  s.setEditMode({ mode: surface, arm: designModeArming(design) });
}

/** Opens `mode` with what it held when it was left, or rests for null: the one body of a mode's tile,
 *  and of its key where the mode is not open already. Notes open shown, where they can open at all. */
export function setMode(mode: BuildMode): void {
  if (mode === 'annotate') showNotesForEditing();
  else useEditorStore.getState().setEditMode({ mode });
}
