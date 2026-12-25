/** A share code as a full exported picture carries it: the code band inside a synthetic composition. */
import type { ShareCodeMeta } from '../../../io/share/codec/payload';
import { BG } from '../../_support/glyph-v2';
import { CURRENT_VERSION } from '../../../io/save/format';

export const META: ShareCodeMeta = { appVersion: 'e2e', saveVersion: CURRENT_VERSION };

/** The tallest Standard page the export options lay out, apart from its code: the page that holds
 *  the least, for a test of what no code carries. */
export const TALLEST_PAGE = { width: 1600, rest: 3076 - 312 };

/** Place a code band inside a synthetic full-image composition. */
export function inComposition(g: { rgba: Uint8Array; width: number; height: number }, padTop = 700, padX = 8) {
  const width = g.width + 2 * padX, height = g.height + padTop + 80;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    out[i * 4] = BG[0]; out[i * 4 + 1] = BG[1]; out[i * 4 + 2] = BG[2]; out[i * 4 + 3] = 255;
  }
  for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) {
    const si = (y * g.width + x) * 4, di = ((y + padTop) * width + (x + padX)) * 4;
    out[di] = g.rgba[si]!; out[di + 1] = g.rgba[si + 1]!; out[di + 2] = g.rgba[si + 2]!; out[di + 3] = 255;
  }
  return { rgba: out, width, height };
}
