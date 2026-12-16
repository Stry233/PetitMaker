/**
 * The stencil module's door: a picture (a word, a glyph, an image) read as terrain. Its callers are
 * the shelf and Help's previews, which read a typed word or dropped picture ahead of the run to show
 * what will be laid and refuse what cannot, and the editor host, which installs the browser seam.
 * Running the plan goes through the facade (`../generate.ts`), which imports `lay/run.ts` directly, so
 * `generateStencil`, `runStencilPlan` and the lay passes stay behind this door.
 */
export { terrainPalette } from './picture/tone';
export { readSourceNature, type SampleOptions } from './picture/sample';
export { isEmojiGrapheme } from './glyph/text-segments';
export { installStencilBrowser, type DecodedImage, type StencilBrowser } from './stencil-browser';
export { islandBox, regionBox, type StencilBox } from './box';
export { ensureGlyphFonts, glyphFontsReady } from './glyph/fonts';
export { rasterizeText } from './glyph/text-raster';
export { textFitsBox } from './plan/text-fit';
export { buildStencilPlan, forgetStencilImage, peekStencilPlan, type PlanInputs, type StencilSource } from './plan/plan';
export { pictureRecipe, type StencilFillKind } from './plan/fill-recipes';
export { planInputsFor, regionAllow, stencilBoxFor, type PlanKnobs } from './plan/plan-inputs';
export { paletteItems } from './plan/palette';
export { stencilFrame } from './stencil-turn';
export { LETTER_SAMPLES } from './plan/letter-samples';
