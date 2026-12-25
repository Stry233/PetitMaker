/**
 * A preset map opened as a copy: its file is loaded when one is asked for, read as a map link's code is
 * and opened through the repair's gate as an opened file is, so the tab's map is saved and stays
 * stored and the copy becomes a map of the player's at its first save. Nothing writes a preset.
 */
import { MAP_PRESETS } from '../../config/maps/presets';
import { inspectMapLink } from '../../io/import/file';
import { mapHeld } from '../../state/session/frame-pose';
import { useEditorStore } from '../../state/store';
import { reportImport } from '../editing/import-report';
import { mapNotKept } from '../live/leave-map';
import { liveTabMap } from '../live/tab-map';
import { getImportFileDeps } from './import-deps';
import { openThroughRepair } from './landmark-repair';
import { keepsEachMap } from './map-library';
import { storedMapOpening } from './restore';

/** How a preset's opening went: its copy is on screen (`opened`), the repair asks its question first
 *  (`asked`), no preset has the id (`unknown`), its file could not be read (`unread`), the
 *  browser keeps one map, where no preset is offered (`one-map`), the map on screen is held by a
 *  planet session or a hand repair (`refused`), it holds work the browser refused to store and no
 *  file keeps (`unsaved`), or a stored map or another preset is being opened in this tab (`busy`). */
export type PresetOpen = 'opened' | 'asked' | 'unknown' | 'unread' | 'one-map' | 'refused' | 'unsaved' | 'busy';

/** The preset's file, from the module that carries the files, which is loaded at the first preset
 *  opened; the offline edition's build swaps it for one that carries none
 *  (`scripts/edition-build.mts:liteAliases`). */
async function presetCode(id: string): Promise<string | null> {
  return (await import('../../assets/map-preset-files')).presetMapCode(id);
}

/** Whether this page offers the presets: where the browser keeps the map a copy would take the place of. */
export function presetsOffered(): boolean {
  return keepsEachMap();
}

/** Whether a preset is being read to open here: one opening at a time, as for the stored maps
 *  (`restore.ts:storedMapOpening`), so that two presses never install one map over another's hold. */
let reading = false;

/** Opens a copy of preset `id` in this tab. */
export async function openPreset(id: string): Promise<PresetOpen> {
  if (!MAP_PRESETS.some((preset) => preset.id === id)) return 'unknown';
  if (!presetsOffered()) return 'one-map';
  const store = () => useEditorStore.getState();
  if (reading || storedMapOpening()) return 'busy';
  if (mapHeld(store())) return 'refused';
  // A map whose newest work is kept nowhere is not left for another on the promise that it stays stored.
  if (liveTabMap().state().status === 'own' && mapNotKept()) return 'unsaved';
  reading = true;
  try {
    const code = await presetCode(id);
    const inspection = code ? await inspectMapLink(code) : null;
    if (inspection?.status !== 'ready') return 'unread';
    // A stored map may have begun to open, or the map on screen been set aside, while the preset was read.
    if (storedMapOpening()) return 'busy';
    if (mapHeld(store())) return 'refused';
    const { preview } = inspection;
    openThroughRepair(preview.report, preview.state, () => {
      const outcome = inspection.commit(getImportFileDeps());
      // The file is the app's own, written under an earlier catalog as often as not: nothing is said of that.
      reportImport(outcome.status === 'imported' ? { ...outcome, warnings: [] } : outcome);
    }, { kind: 'map', state: preview.state });
    return store().repairSession ? 'asked' : 'opened';
  } finally {
    reading = false;
  }
}
