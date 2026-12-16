/*
 * A picture to build from, and the two things a generator does with one.
 *
 * A stencil is an input, not something a generator draws. Turning a letter, an emoji or a photograph
 * into pixels needs a canvas, and the candidate/preview pipeline runs in a worker that is
 * browser-API-free by construction (`tools/generation/run/candidate.worker.ts`). So the main thread
 * rasterizes once (`glyph/text-raster.ts`) and hands the result down as plain numbers,
 * which is also what lets everything below be tested with no browser at all: feed it a stencil.
 *
 * It carries coverage and colour because the two modes ask different questions of the same picture.
 * The text mode asks "is this cell inside the shape", and builds the shape out of terrain or out of
 * objects. The image mode ignores shape and asks "what colour is this cell", then picks the terrain
 * whose own colour comes closest. One structure answers both.
 */
import type { CatalogItem } from '../../../core/model/types';
import type { Stencil } from '../recipe';
import { isCoating, isCrossing } from '../../../core/model/catalog/traits';

export type { Stencil };

/**
 * Whether an item can tile a shape, which is the only thing the letter mode does with one.
 *
 * A letter needs the same item many times over, so anything the rules cap is unusable here: an
 * item with `maxCount` makes a letter whose cells past that count are refused. A bridge or a ramp spans terrain it is placed against rather than standing on it, so
 * neither tiles either, whatever its count.
 *
 * Read from the item, never from a list of ids: a catalog addition is then offered or excluded on
 * its own terms with nothing here to update.
 */
export function tilesAShape(item: CatalogItem): boolean {
  if (item.maxCount !== undefined) return false;
  if (isCrossing(item)) return false;
  if (isCoating(item)) return false;   // laid by the road tools
  return true;
}

/** Below this, a cell is not considered part of the shape. Half coverage: a glyph's stem should keep
 *  its width, and an antialiased edge should land on the side it mostly covers. */
export const COVERAGE_ON = 128;

/** Below this alpha, a source pixel is not part of the picture: it is drawn where it is at least half
 *  opaque, so a sticker on a transparent field is read on the sticker. */
export const ALPHA_DRAWN = 128;

/**
 * The least coverage that counts as the face having touched a cell: a quarter of the way to the
 * threshold, which is a quarter of the cell inked.
 *
 * A quarter because it has to sit clear of both neighbours of the question it answers. Above it are
 * the cells an antialiased edge grazes — a stroke passing near a corner leaves a third or a half —
 * and below it is the noise a rasterizer leaves in a cell the drawing does not enter at all. What
 * reads it wants "did the face put ink here", and both a lower bar (which would call the noise ink)
 * and a higher one (which would call a grazed corner empty) answer a different question.
 */
export const TOUCHED_INK = COVERAGE_ON / 4;

/** Absolute brush floor; individual glyph acceptance is measured after rasterization. */
const GLYPH_ABSOLUTE_FLOOR = 5;

/** Short-side floors shared by the shelf gate and region brush. */
export const STENCIL_MIN_SIDE = { text: GLYPH_ABSOLUTE_FLOOR, image: 7 } as const;

/** Smaller image boxes retain area-averaged detail before matching the material palette. */
export const COMPACT_IMAGE_LIMIT = 20;

/** Whether the stencil claims cell (x, y) as part of its shape. */
export function covered(s: Stencil, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= s.width || y >= s.height) return false;
  return (s.coverage[y * s.width + x] ?? 0) >= COVERAGE_ON;
}
