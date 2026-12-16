import type { Rect } from '../../core/grid/rect';
import type { I18nKey } from '../../i18n/keys';
/** The export sizes, smallest first, as the Size control offers them. */
export const RESOLUTION_KEYS = ['compact', 'standard', 'high', 'original'] as const;
export type ResolutionKey = typeof RESOLUTION_KEYS[number];
/** User-facing export preset (the primary control). `share` draws the PetitGlyph band that lets
 *  another editor rebuild the map; `plain` draws none. */
export const EXPORT_PRESETS = ['share', 'plain'] as const;
export type ExportPreset = typeof EXPORT_PRESETS[number];
export interface ExportOptions {
  title: string; description: string;
  preset: ExportPreset;
  // Appearance (advanced/Details):
  showBadge: boolean; layerPreview: boolean; card3d: boolean; grid: boolean; footer: boolean;
  /** Draw the plan-notes layer in the map band. PetitGlyph data is independent of this choice. */
  annotations: boolean;
  /** Footer line template: literal text + {tokens} + an optional {fill} that right-aligns the rest. */
  footerTemplate: string;
  resolution: ResolutionKey; // "Size"
}

/** A picture's choices without the map's own words: what a caller hands an export or a preview,
 *  which read the title and description from the map, and what the window remembers. */
export type PictureChoices = Omit<ExportOptions, 'title' | 'description'>;

/** Whether the export carries the PetitGlyph band, which only the share preset draws. */
export function isImportable(o: Pick<ExportOptions, 'preset'>): boolean {
  return o.preset === 'share';
}

/** Apply a preset onto the options (the other controls remain individually tweakable). */
export function applyPreset(o: ExportOptions, preset: ExportPreset): ExportOptions {
  return { ...o, preset };
}
/** Rows the export asked for but could not fill: a share code that failed to build or a 3D card
 *  with no still. The layout closes them as though they were never chosen. */
export interface DroppedRows { codeBand?: boolean; card3d?: boolean }
export interface Badge { kind: 'ai' | 'procedural'; label: I18nKey; color: string }
export interface ExportComposition {
  width: number; height: number;
  /** Scale factor: BASE_WIDTH → actual width. Multiply font sizes by this. */
  scale: number;
  map: Rect; header?: Rect; layerCol?: Rect; layerLabel?: Rect; card3d?: Rect; codeBand?: Rect; footer?: Rect;
  badges: Badge[];
  /** True when a share code was requested but the composition is too small to host one
   *  (below the codec's minimum module base) — the caller should toast export.code_too_small. */
  codeBandUnavailable?: boolean;
  /** Nothing was asked for but the map itself: the canvas is the map band — no card margins, no
   *  frame stroke, no corner rounding. See computeComposition. */
  bare?: boolean;
  /** The maker's band, always carrying the lockup and optionally the deployment's site mark. */
  brand: Rect;
}

/** The pictures a blueprint card can show, as the Image tab offers them: never neither. */
export const BLUEPRINT_PREVIEWS = ['2d', '3d', 'both'] as const;
export type BlueprintPreviews = typeof BLUEPRINT_PREVIEWS[number];

/** The most blueprints one share image can show. */
export const BLUEPRINTS_PER_IMAGE = 6;

/** A blueprint share image's choices: Share or Plain Image and the parts that can be turned off. The
 *  name and the maker's band always show, and Adapted from shows wherever a blueprint has one. */
export interface BlueprintImageOptions {
  preset: ExportPreset;
  /** Show and write every author as Anonymous, on the cards and in the code. */
  anonymous: boolean;
  /** Each card's item icons with their counts. */
  items: boolean;
  /** Which pictures each card shows: its top view, its 3D picture in the top view's place, or both. */
  previews: BlueprintPreviews;
  /** The map's own cell grid over the pictures a card shows. */
  ruler: boolean;
  footer: boolean;
  /** The most blueprints one image shows, 1 to `BLUEPRINTS_PER_IMAGE`. */
  perImage: number;
}

export const DEFAULT_BLUEPRINT_IMAGE_OPTIONS: BlueprintImageOptions = {
  preset: 'share', anonymous: false, items: true, previews: '2d', ruler: false, footer: true, perImage: BLUEPRINTS_PER_IMAGE,
};

/** Whether a card shows its top view, and its 3D picture. */
export const showsTopView = (o: Pick<BlueprintImageOptions, 'previews'>): boolean => o.previews !== '3d';
export const shows3d = (o: Pick<BlueprintImageOptions, 'previews'>): boolean => o.previews !== '2d';

/** What a card's layout depends on: how many kinds of item it lists, roads among them, and whether
 *  it names an original. */
export interface BlueprintCardFacts { itemKinds: number; roadKinds: number; adapted: boolean }

/** One blueprint's item list beside its picture, sectioned as the build checklist is. */
export interface BlueprintListLayout {
  /** The list's heading row, above its panel. */
  label: Rect;
  panel: Rect;
  /** Each section's head row: the objects' and the roads', those shown. */
  heads: { rect: Rect; section: 'objects' | 'roads' }[];
  /** The line between the two sections. */
  rule?: Rect;
  /** The item rows, in the card's list order. */
  rows: Rect[];
  /** The row counting the kinds left out. */
  more: { rect: Rect; count: number } | null;
}

/** Where one blueprint's card stands, every part placed. */
export interface BlueprintCardLayout {
  /** The card's own panel; absent on the image of one blueprint shared alone, which its name heads. */
  panel?: Rect;
  /** The top view, square, where the card shows one. */
  view?: Rect;
  lifted?: Rect;
  name: Rect;
  author: Rect;
  origin?: Rect;
  /** The size and object count pills. */
  pills: Rect;
  /** The item tiles, in the card's list order, and the tile counting the kinds left over. */
  items?: { tiles: Rect[]; more: { rect: Rect; count: number } | null };
  /** One blueprint shared alone lists its items by name instead of tiles. */
  list?: BlueprintListLayout;
}

export interface BlueprintComposition {
  width: number; height: number;
  /** Scale factor: BASE_WIDTH → actual width. Multiply font sizes by this. */
  scale: number;
  /** The set's title and its count, or which image of a split set this is. */
  header?: Rect;
  cards: BlueprintCardLayout[];
  codeBand?: Rect;
  codeBandUnavailable?: boolean;
  footer?: Rect;
  brand: Rect;
}
