/** The autosave slot as a sink, for tests that make an autosave of their own: a save goes where
 *  every release kept it, as the app's own autosave stores where the browser keeps one map. */
import type { AutosaveSink } from '../../io/storage/autosave';
import { oneMapBackend, ONE_MAP_ID } from '../../io/storage/maps/map-backend';

export const slotSink: AutosaveSink = { write: (save) => oneMapBackend.put(ONE_MAP_ID, null, save) };
