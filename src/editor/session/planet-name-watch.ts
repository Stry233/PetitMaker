/** The background check of planet names not yet checked, for as long as the session is installed. */
import { listPlanets, onPlanetLibraryChange } from '../../io/storage/planet-library';
import { uncheckedPlanetName } from '../../state/text-check/planet-name-verdict';
import { useEditorStore } from '../../state/store';

/** Runs `review` (the edition's planet name check) whenever a name still waits for it: a library entry
 *  not yet checked, or the open map's own planet that no entry names, as the editor starts, after
 *  every library write and as another planet opens. Returns the stop. */
export function watchUncheckedPlanetNames(review: () => void): () => void {
  const check = (): void => {
    const entries = listPlanets();
    const template = useEditorStore.getState().gridState?.template;
    if (entries.some((e) => !e.nameReviewed) || (template && uncheckedPlanetName(template, entries) !== null)) review();
  };
  let template = useEditorStore.getState().gridState?.template;
  const offStore = useEditorStore.subscribe((next) => {
    if (next.gridState?.template === template) return;
    template = next.gridState?.template;
    check();
  });
  const offLibrary = onPlanetLibraryChange(check);
  check();
  return () => { offStore(); offLibrary(); };
}
