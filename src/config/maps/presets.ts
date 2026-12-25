import type { I18nKey } from '../../i18n/keys';

/** A preset map: a map its maker gave the project, which the window of maps offers after the
 *  player's own and opens as a copy. */
export interface MapPreset {
  /** Names the preset's files (`assets/map-preset-files.ts`, `assets/map-preset-pictures.ts`) and the command's argument. */
  id: string;
  nameKey: I18nKey;
  /** The maker's name as the card credits it, the same in every language. */
  maker: string;
  /** The planet the map stands on. */
  templateId: string;
  /** The objects a copy of the preset opens with, the planet's own landmarks left out, as the library counts a map's. */
  objects: number;
}

export const MAP_PRESETS: readonly MapPreset[] = [
  { id: 'peach-island', nameKey: 'maps.preset_peach_island', maker: '鱼松', templateId: 'hexia', objects: 3218 },
  { id: 'chinese-garden', nameKey: 'maps.preset_chinese_garden', maker: '鱼松', templateId: 'hexia', objects: 6069 },
];
