// Barrel: the versioned save-format surface.
export { CURRENT_VERSION, MAP_FILE_FORMAT, type SaveFile, type SaveObject, type RawSave, type PersistedCamera } from './types';
export { migrateToCurrent } from './migrate';
