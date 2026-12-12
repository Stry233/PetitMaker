/**
 * Async icon dominant-colour extraction for the 3D preview (browser-only).
 *
 * Loads an icon's picture (`view/shared/icon/icon-picture`), then hands it to the shared sampleIconRGB
 * (view/shared/icon/icon-sampling) — the same mid-luminance averaging the 2D deletion puff uses. This
 * file owns only the 0..1 normalization (the palette convention); loading and sampling live in one place.
 *
 * Returns sRGB components in 0..1, or null if the icon has no usable colour / fails to load.
 * Results are cached per icon, except a failed load's, which the next ask repeats.
 */
import type { IconArt } from '../../../assets/icon-urls';
import { loadIconPicture } from '../../shared/icon/icon-picture';
import { sampleIconRGB } from '../../shared/icon/icon-sampling';

type Rgb = [number, number, number];

const cache = new Map<IconArt, Promise<Rgb | null>>();

export function iconDominantColor(art: IconArt): Promise<Rgb | null> {
  const cached = cache.get(art);
  if (cached) return cached;
  const p = typeof document === 'undefined' || typeof Image === 'undefined'
    ? Promise.resolve(null)
    : loadIconPicture(art).then((picture) => {
      if (!picture) cache.delete(art);
      const rgb = picture ? sampleIconRGB(picture) : null;
      return rgb ? [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255] as Rgb : null;
    });
  cache.set(art, p);
  return p;
}
