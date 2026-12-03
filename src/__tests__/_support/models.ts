/** Every catalog model fetched, as a scene fetches the ones it draws, so a test reads specs at once. */
import { loadModels, modelSidecarIds } from '../../config/catalog/models';

export function loadEveryModel(): Promise<void> {
  return loadModels(modelSidecarIds());
}
