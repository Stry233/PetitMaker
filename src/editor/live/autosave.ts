// The app's one autosave, reading the cameras from the view host and the undo stack from the store,
// and storing through the tab's binding to its map.
import { createAutosave } from '../../io/storage/autosave';
import { persistedCamera } from '../../io/save/sections/camera';
import { host } from '../host/host';
import { useEditorStore } from '../../state/store';
import { liveTabMap } from './tab-map';

export const autosave = createAutosave({
  camera: () => persistedCamera(host.camera.get2d(), host.camera.get3d()),
  history: (state) => {
    const { commandExecutor: executor, gridState } = useEditorStore.getState();
    if (!executor || (gridState && gridState !== state)) return undefined;
    return executor.getUndoEntries();
  },
  sink: { write: (save, facts, how) => liveTabMap().write(save, facts, how), made: () => liveTabMap().made(), starved: () => liveTabMap().starved() },
});
