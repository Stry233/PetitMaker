/** What a picture kind deals its batch from: the samples, the hand a seed draws of them, and the faces a letter card is drawn in. */
import { BRAND_LOGO_URL } from '../../../assets/brand-logo';
import { neighborPortraitUrl } from '../../../assets/neighbor-urls';
import { NEIGHBORS } from '../../../config/neighbors';
import type { LocalizedName } from '../../../core/model/locale';
import { CANDIDATES, type StencilKind } from '../../../tools/generation/kinds';
import { LETTER_SAMPLES, ensureGlyphFonts, glyphFontsReady, type StencilSource } from '../../../tools/generation/stencil';
import { makeRng } from '../../../core/base/rng';

/** One example a picture kind deals: a letter to build, or a picture to build from. */
export interface StencilSample extends StencilSource {
  id: string;
  /** What a picture is, where it is not the app's own mark: a neighbour's name, since none of these
   *  pictures is a catalog item. */
  name?: LocalizedName;
}

/** What a picture kind's batch is dealt from: its input is the recipe, so a pool's order is part of
 *  a hand's seed. Pictures are the app's own mark, then each neighbour whose portrait ships. */
const POOLS: Readonly<Record<StencilKind, readonly StencilSample[]>> = {
  text: LETTER_SAMPLES.map((text) => ({ id: text, text })),
  image: [
    { id: 'logo', src: BRAND_LOGO_URL },
    ...NEIGHBORS.flatMap(({ id, name }) => {
      const src = neighborPortraitUrl(id);
      return src ? [{ id, src, name }] : [];
    }),
  ],
};

/** The samples a picture kind deals its batch from. */
export function samplePool(input: StencilKind): readonly StencilSample[] {
  return POOLS[input];
}

/**
 * The hand a picture kind's batch is dealt: `CANDIDATES` samples drawn from `pool` without
 * replacement by `seed`, the batch seed the terrain kinds use; a pool shorter than the hand deals all
 * of it. New batch deals another seeded hand, and the visitor's own card is untouched.
 */
export function dealHand<T>(pool: readonly T[], seed: number): T[] {
  if (pool.length <= CANDIDATES) return [...pool];
  const rng = makeRng(seed);
  const bag = [...pool];
  const out: T[] = [];
  for (let i = 0; i < CANDIDATES; i++) {
    out.push(...bag.splice(Math.floor(rng.float() * bag.length), 1));
  }
  return out;
}

/** Whether the shipped faces a letter card draws `text` in have arrived, so its picture shows the glyph it lays. */
export function stencilFontsReady(text: string): boolean {
  return glyphFontsReady(text);
}

/** Fetches the faces a letter card draws `text` in; resolves once each arrived or failed. */
export function loadStencilFonts(text: string): Promise<void> {
  return ensureGlyphFonts(text);
}
