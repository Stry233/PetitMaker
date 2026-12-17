/**
 * Generation-shelf options and its sliders' geometry; the card and shelf geometry the generate,
 * Blueprint and object shelves share is `../shelf-card.ts`.
 * Every limit and engine trait is generation's (`tools/generation/facts.ts`), read here in the shelf's units.
 */
import { forEdition, type EditionVariant } from '../../../../platform/build/edition';
import {
  CANDIDATES, KIND_ENGINE, RECIPE_RANGES, SEED_MAX, STENCIL_MIN_SIDE, fillTakesElevation, fillTakesItem, kindNeeds,
  type GenerateKind, type KindEngine, type StencilFillKind,
} from '../../../../tools/generation/facts';
import { hasCustomCard } from '../../../../editor/editing/custom-card';
import type { HelpPageId } from '../../../../editor/help/page-schema';
import type { SliderShape } from '../BarSlider';
import type { I18nKey } from '../../../../i18n/keys';

export type { GenerateKind, StencilFillKind };
export { CANDIDATES, STENCIL_MIN_SIDE, fillTakesElevation, fillTakesItem, hasCustomCard };

/** How a kind is shown: its tab's name, its object material's name and its Help page. */
interface KindDisplay {
  readonly labelKey: I18nKey;
  /** The object material's name: one chosen item for a letter, a mixed composition for a picture. */
  readonly objectFillKey: I18nKey;
  /** The Help page the kind's tab opens. */
  readonly helpPage: HelpPageId;
}

const KIND_DISPLAY: Readonly<Record<GenerateKind, KindDisplay>> = {
  maze: { labelKey: 'generate.kind_maze', objectFillKey: 'generate.fill_object', helpPage: 'maze' },
  text: { labelKey: 'generate.kind_text', objectFillKey: 'generate.fill_object', helpPage: 'gen-letter' },
  image: { labelKey: 'generate.kind_image', objectFillKey: 'generate.fill_mixed', helpPage: 'gen-picture' },
  island: { labelKey: 'generate.kind_planet', objectFillKey: 'generate.fill_object', helpPage: 'gen-island' },
};

/** Everything the shelf, its strip and Help read about a kind, the engine's traits beside how it is
 *  shown; no surface tests a kind by name. */
export const GENERATE_KIND: Readonly<Record<GenerateKind, KindEngine & KindDisplay>> = {
  maze: { ...KIND_ENGINE.maze, ...KIND_DISPLAY.maze },
  text: { ...KIND_ENGINE.text, ...KIND_DISPLAY.text },
  image: { ...KIND_ENGINE.image, ...KIND_DISPLAY.image },
  island: { ...KIND_ENGINE.island, ...KIND_DISPLAY.island },
};

interface GenerateTab {
  id: GenerateKind;
  labelKey: I18nKey;
}

/** Display order, left to right. */
const ALL_TABS: readonly (GenerateTab & EditionVariant<GenerateTab>)[] = (['maze', 'text', 'image', 'island'] as const).map((id) => {
  const needs = kindNeeds(id);
  return { id, labelKey: GENERATE_KIND[id].labelKey, ...(needs ? { needs } : {}) };
});

export const TABS: readonly GenerateTab[] = forEdition(ALL_TABS);

/** Available materials by generated content kind. */
export function fillKindsFor(kind: GenerateKind): readonly StencilFillKind[] {
  return GENERATE_KIND[kind].fills;
}

/** Explicit keys keep every material visible to translation checks. */
const FILL_KEY: Record<StencilFillKind, I18nKey> = {
  mountain: 'generate.fill_mountain',
  water: 'generate.fill_water',
  object: 'generate.fill_object',
  flora: 'generate.fill_flora',
  trees: 'generate.fill_trees',
  road: 'generate.fill_road',
  print: 'generate.fill_print',
};

export function fillLabelKey(kind: GenerateKind, fill: StencilFillKind): I18nKey {
  return fill === 'object' ? GENERATE_KIND[kind].objectFillKey : FILL_KEY[fill];
}

/** The picture's contrast knob, as the slider reads it: percent, 100 leaving the image alone. */
export const CONTRAST = {
  min: Math.round(RECIPE_RANGES.contrast.min * 100), max: Math.round(RECIPE_RANGES.contrast.max * 100),
  default: Math.round(RECIPE_RANGES.contrast.default * 100),
} as const;

/** Maximum user-perceived characters in a text stencil. */
export const TEXT_MAX_CHARS = RECIPE_RANGES.textChars.max;

/** Shared generator slider geometry, in design pixels. */
const sliderAt = (y: number): SliderShape => ({
  track: { x: 3038, y, w: 454, h: 79 },
  first: 3089,
  last: 3441,
  centreY: y + 39.5,
  tick: 22,
  knob: 96,
  pip: 31,
});

export const SLIDERS = {
  upper: sliderAt(1511),
  maxLayer: sliderAt(1612),
} as const;

/** Scenery richness as a UI percentage; the engine receives a 0..1 fraction. */
export const RICHNESS = {
  min: RECIPE_RANGES.richness.min * 100, max: RECIPE_RANGES.richness.max * 100, default: Math.round(RECIPE_RANGES.richness.default * 100),
} as const;

/** Corridor width, the maze's own knob. */
export const CORRIDOR = RECIPE_RANGES.corridorWidth;
export const ENTRANCE_COUNT = RECIPE_RANGES.entranceCount;

/** The tallest layer a kind may raise. */
export function maxElevationFor(kind: GenerateKind): number {
  return GENERATE_KIND[kind].maxElevation;
}

/** Every kind raises at least one layer; elevation zero clears terrain. */
export const MIN_ELEVATION = RECIPE_RANGES.maxElevation.min;

/** How wide the field lets a recipe number get, in digits. `SEED_MAX - 1` is ten of them. */
export const SEED_DIGITS = String(SEED_MAX - 1).length;
