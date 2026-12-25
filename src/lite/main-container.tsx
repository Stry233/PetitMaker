// The entry of a host whose container keeps the tool's data (`LiteHost.containerStorage`): the app's
// modules read stored settings as they load, so they load once that storage has been read into the
// page's key store. The bundler runs a module asked for this way only when it is asked for.
import { openHostStorage } from '../platform/host/host-bridge';
import { unavailableStore } from '../platform/storage/container-store';
import { keepInHostStore } from '../platform/storage/prefs';

// An opening that failed keeps nothing, never the browser's storage, and the app loads all the same.
void (openHostStorage ? openHostStorage().catch(() => unavailableStore()) : Promise.resolve(null))
  .then((store) => { if (store) keepInHostStore(store); })
  .then(() => import('./main'));
