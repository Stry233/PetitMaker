/**
 * The game's furniture facts beyond each item's own: which parts have a front a set must turn, the
 * kinds of place a set furnishes, and the series of the build-menu items, pieces made as one set
 * (Nelumbra, Laneway Iron, Radiant Star), each with the kinds of place it furnishes. An item names its
 * series in `furnishing.series`; a series' members are the items naming it, in catalog order.
 *
 * Generation draws a set's series from this list in this order, so a row is only ever appended.
 */
import type { FurnishingPart } from '../../core/model/catalog/furnishing';

/** Whether each part's model has a front: a seat's open side, a cabinet's doors. */
export const FURNISHING_FRONTS: Readonly<Record<FurnishingPart, boolean>> = {
  seat: true, bench: true, bed: true, lounger: true, swing: true, table: false, 'low-table': false, desk: true,
  shelf: true, counter: true, 'floor-lamp': false, 'street-lamp': false, tabletop: false, 'table-lamp': false,
  rug: false, planter: false, topiary: false, fence: true, screen: true, fountain: false, pavilion: true,
  hearth: false, tent: true, statue: false, rockery: false, parasol: false, arch: true, sign: true,
  'street-fixture': false, bin: false, appliance: true, farm: false, stall: true, 'side-cabinet': true,
  crate: false, workbench: true, 'camp-piece': false, ornament: false, play: false, plush: false, 'on-water': false,
};

/** The kinds of place a series of the game's furniture belongs to, which a set asks for. */
export const FURNISHING_THEMES = ['garden', 'street', 'cafe', 'seaside', 'camp', 'harvest', 'study', 'play', 'home', 'snow'] as const;

export type FurnishingTheme = (typeof FURNISHING_THEMES)[number];

/** The themes the street's own furniture comes from, where no block's kit furnishes it. */
export const STREET_FURNISHING: readonly FurnishingTheme[] = ['street'];

interface FurnitureSeries {
  readonly id: string;
  readonly themes: readonly FurnishingTheme[];
}

export const FURNITURE_SERIES: readonly FurnitureSeries[] = [
  { id: 'floradise', themes: ['garden', 'cafe'] },
  { id: 'sprouting-star', themes: ['garden', 'street'] },
  { id: 'holiday', themes: ['seaside'] },
  { id: 'leisurely-pause', themes: ['cafe', 'garden'] },
  { id: 'street', themes: ['street'] },
  { id: 'sunflower', themes: ['garden', 'seaside'] },
  { id: 'bazaar', themes: ['street', 'cafe'] },
  { id: 'stone-garden', themes: ['garden'] },
  { id: 'reading-room', themes: ['study'] },
  { id: 'greenhouse', themes: ['harvest'] },
  { id: 'nelumbra', themes: ['garden', 'study'] },
  { id: 'fresh-start', themes: ['home'] },
  { id: 'music-tiles', themes: ['play'] },
  { id: 'redcap-grove', themes: ['garden', 'home'] },
  { id: 'general-store', themes: ['street'] },
  { id: 'art-studio', themes: ['study'] },
  { id: 'daisy', themes: ['home', 'garden'] },
  { id: 'floral-patchwork', themes: ['garden', 'home'] },
  { id: 'grainharvester', themes: ['harvest'] },
  { id: 'maizeglow', themes: ['home'] },
  { id: 'radiant-star', themes: ['camp'] },
  { id: 'fluffy-clouds', themes: ['home'] },
  { id: 'golden-savanna', themes: ['camp'] },
  { id: 'harborlight', themes: ['seaside', 'study'] },
  { id: 'seaside-serenade', themes: ['seaside'] },
  { id: 'supermarket', themes: ['street'] },
  { id: 'winter-plum', themes: ['home'] },
  { id: 'green-pitch', themes: ['play'] },
  { id: 'laneway', themes: ['street'] },
  { id: 'peach-grove', themes: ['garden'] },
  { id: 'baridi', themes: ['home', 'garden'] },
  { id: 'cloudherder', themes: ['home'] },
  { id: 'dawning-dew', themes: ['home'] },
  { id: 'fluffy-snow', themes: ['snow'] },
  { id: 'emerald-garden', themes: ['garden'] },
  { id: 'avocuddle', themes: ['home'] },
  { id: 'harvestsong', themes: ['harvest'] },
  { id: 'icy-fluorite', themes: ['snow'] },
  { id: 'firstlight', themes: ['home'] },
  { id: 'glowspire', themes: ['cafe'] },
  { id: 'food-fair', themes: ['street', 'cafe'] },
  { id: 'harvest', themes: ['harvest'] },
  { id: 'rattan', themes: ['cafe', 'garden'] },
  { id: 'snowmelt', themes: ['snow'] },
  { id: 'wildwinds', themes: ['camp'] },
];
