// The live map as a link: what a host's share panel and a copied link to the app's own site both carry.
import { exportableState, withDesignNotes } from '../../../io/export/exportable';
import type { MapLinkExtras } from '../design-notes';
import type { ExportableState } from '../../../io/save/exportable-state';
import { CURRENT_VERSION } from '../../../io/save/format';
import type { ShareCodeMeta } from '../../../io/share';
import type { MapProvenanceSummary } from '../../../core/provenance/types';
import { APP_VERSION } from '../../../platform/build/build-info';
import { useEditorStore } from '../../../state/store';
import { planetNaming } from '../../planet/planet-names';

/** What `make` writes for the live map, a link or what it says of one, carrying `extras` where they fit; null where no map is open. */
export async function liveMapLink<T>(
  make: (state: ExportableState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta) => Promise<T>,
  extras?: MapLinkExtras,
): Promise<T | null> {
  const store = useEditorStore.getState();
  const state = store.gridState;
  if (!state) return null;
  const summary = store.commandExecutor?.getProvenanceSummary() ?? null;
  const meta = { appVersion: APP_VERSION, saveVersion: CURRENT_VERSION, createdAt: new Date().toISOString() };
  // A copy of what edits change in place (cells, objects, annotations, notes), taken in this turn: the
  // encoder reads them after it yields, and the link carries the map as it was when this was called.
  const standing = {
    ...state,
    cells: structuredClone(state.cells), objects: structuredClone(state.objects),
    annotations: state.annotations && structuredClone(state.annotations), notes: state.notes && structuredClone(state.notes),
  };
  return make(withDesignNotes(exportableState(standing, planetNaming(store.locale)), extras?.designNotes), summary, meta);
}
