import * as PIXI from 'pixi.js-legacy';
import type { IconArt } from '../../../assets/icon-urls';
import { holdFailedImage } from '../../../platform/async/art-retry';
import { frameCanvas, iconCut, loadIconPicture, onLateCuts, type IconPicture } from '../../shared/icon/icon-picture';
import { sampleIconRGB } from '../../shared/icon/icon-sampling';

const _iconTexCache = new Map<string, PIXI.Texture>();
/** Full-size source texture per icon URL — the LOD cache above keys by `url@bucket`,
 *  so colour sampling needs its own url-keyed handle to the loaded image. */
const _iconBaseByUrl = new Map<string, PIXI.Texture>();

/** Stepped-halving downscale: repeatedly halve on a canvas until <= 2x target,
 *  then draw at target with high-quality smoothing. One box-filter step per
 *  octave beats a single big GPU/canvas downscale (no shimmer, no mush) and
 *  works identically on WebGL1/Canvas2D where npot mipmaps are unavailable. */
function steppedDownscale(img: IconPicture, target: number): HTMLCanvasElement {
  let src: IconPicture = img;
  let w = src.width, h = src.height;
  const scale = target / Math.max(w, h);
  while (Math.max(w, h) > target * 2) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w / 2)); c.height = Math.max(1, Math.round(h / 2));
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    src = c; w = c.width; h = c.height;
  }
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(img.width * scale));
  out.height = Math.max(1, Math.round(img.height * scale));
  const g = out.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, out.width, out.height);
  return out;
}

/** Hands a texture's picture to the next retry each time its load fails; the retry loads it into the
 *  same texture, so every sprite already built on it fits itself when the picture lands. */
const heldOnFailure = new WeakSet<PIXI.BaseTexture>();
function holdOnFailure(base: PIXI.BaseTexture): void {
  if (heldOnFailure.has(base) || base.valid) return;
  heldOnFailure.add(base);
  const resource = base.resource as unknown as { source?: unknown; load?: () => Promise<unknown> } | null;
  // Pixi rejects its load promise on a failure, which the retry outlives.
  resource?.load?.().catch(() => {});
  base.on('error', () => { if (resource?.source instanceof HTMLImageElement) holdFailedImage(resource.source); });
}

/** Bumped whenever an icon's cache entry is ASYNC-swapped to its downscaled LOD texture (image
 *  decode lands after getIconTexture returned the raw fallback). Skip-if-unchanged consumers
 *  (ObjectLayer.updateLod) must include this in their gate or they pin the raw texture forever. */
let _iconLodVersion = 0;
export function iconLodVersion(): number { return _iconLodVersion; }

/** Sets a texture up as every icon texture is drawn: mipmapped, anisotropic, linear. */
function iconSampling(tex: PIXI.Texture): PIXI.Texture {
  tex.baseTexture.mipmap = PIXI.MIPMAP_MODES.ON;
  tex.baseTexture.anisotropicLevel = 8;
  tex.baseTexture.scaleMode = PIXI.SCALE_MODES.LINEAR;
  return tex;
}

/**
 * Icon texture at a display LOD. `targetPx` = the sprite's on-screen budget in
 * Device px (box size x renderer resolution x a zoom headroom); it is bucketed
 * to powers of two so a handful of LODs serve every zoom. Sources are usually
 * much larger than their map footprint — pre-downscaling with stepped halving
 * keeps 4K fit-to-map views crisp where raw `LINEAR` (or trilinear between far
 * mip levels) reads blurry. Falls back to the raw texture until the image
 * loads (the sprite re-fits on the baseTexture's 'loaded'); a packed icon has
 * its own texture from the start (`frameTexture`).
 */
export function getIconTexture(art: IconArt, targetPx = 256): PIXI.Texture {
  const bucket = Math.min(1024, Math.max(64, 2 ** Math.ceil(Math.log2(targetPx))));
  if (art.frame) return frameTexture(art, bucket);
  const { url } = art;
  const key = `${url}@${bucket}`;
  let tex = _iconTexCache.get(key);
  if (!tex) {
    const raw = PIXI.Texture.from(url);
    holdOnFailure(raw.baseTexture);
    _iconBaseByUrl.set(url, raw);
    iconSampling(raw);
    tex = raw;
    const swap = () => {
      const src = (raw.baseTexture.resource as { source?: CanvasImageSource }).source;
      if (!(src instanceof HTMLImageElement) || Math.max(src.width, src.height) <= bucket * 1.25) return;
      const lod = PIXI.Texture.from(steppedDownscale(src, bucket));
      lod.baseTexture.mipmap = PIXI.MIPMAP_MODES.ON;
      lod.baseTexture.anisotropicLevel = 8;
      _iconTexCache.set(key, lod);
      _iconLodVersion++; // callers caching getIconTexture results re-fetch on the next LOD pass
    };
    if (raw.baseTexture.valid) swap();
    else raw.baseTexture.once('loaded', () => { swap(); });
    _iconTexCache.set(key, tex);
  }
  return tex;
}

/** The icon at its own size as one texture: the picture itself, or a packed icon's whole cut. */
export function iconTexture(art: IconArt): PIXI.Texture {
  return art.frame ? frameTexture(art, Math.max(art.frame.w, art.frame.h)) : PIXI.Texture.from(art.url);
}

/** A packed icon's texture on its cut, the one every bucket hands out until the atlas has decoded. */
const _cutTexCache = new Map<IconArt, PIXI.Texture>();
const _frameTexCache = new Map<IconArt, Map<number, PIXI.Texture>>();
// A cut made late lands on the canvas its texture was built on.
onLateCuts((arts) => {
  for (const art of arts) {
    const tex = _cutTexCache.get(art);
    if (tex && !tex.baseTexture.destroyed) (tex.baseTexture.resource as PIXI.CanvasResource).update();
  }
  _iconLodVersion++;
});

/**
 * A packed icon's texture `bucket` px on its long side at most, drawn from the icon's own cut, never
 * the atlas, so no mip level reaches a neighbour. Until the atlas has decoded every bucket hands out the
 * texture on the cut's canvas, which turns valid in place ('loaded') as the raw picture does above, and
 * the LOD pass then swaps in the bucket's. A cut whose atlas failed to load is asked for again here and
 * stays empty until a load of that atlas fills it in place (`onLateCuts`).
 */
function frameTexture(art: IconArt, bucket: number): PIXI.Texture {
  const cut = iconCut(art);
  if (!cut) {
    let tex = _cutTexCache.get(art);
    if (!tex) {
      tex = iconSampling(PIXI.Texture.from(frameCanvas(art)!));
      const landed = tex;
      void loadIconPicture(art).then((picture) => {
        if (!picture || landed.baseTexture.destroyed) return;
        (landed.baseTexture.resource as PIXI.CanvasResource).update();
        _iconLodVersion++;
      });
      _cutTexCache.set(art, tex);
    } else {
      void loadIconPicture(art);
    }
    return tex;
  }
  if (Math.max(cut.width, cut.height) <= bucket * 1.25) return _cutTexCache.get(art) ?? iconSampling(PIXI.Texture.from(cut));
  let byBucket = _frameTexCache.get(art);
  if (!byBucket) { byBucket = new Map(); _frameTexCache.set(art, byBucket); }
  let tex = byBucket.get(bucket);
  if (!tex) {
    tex = iconSampling(PIXI.Texture.from(steppedDownscale(cut, bucket)));
    byBucket.set(bucket, tex);
  }
  return tex;
}

/**
 * Waits until each of these icons has decoded, so a caller that draws once gets sprites rather than
 * holes.
 *
 * The editor never needs this: a sprite built on a texture still in flight re-fits itself when the
 * image lands and the next frame shows it. A capture has no next frame — it is one synchronous
 * pass over a map nobody is looking at — so the art has to be here before it starts. A texture that
 * fails to load resolves like any other: one missing sprite, never a caller left waiting.
 */
export function decodeIcons(arts: Iterable<IconArt>): Promise<void[]> {
  return Promise.all([...arts].map((art) => (art.frame ? loadIconPicture(art).then(() => {}) : new Promise<void>((resolve) => {
    const base = PIXI.Texture.from(art.url).baseTexture;
    if (base.valid) { resolve(); return; }
    base.once('loaded', () => resolve());
    base.once('error', () => resolve());
  }))));
}

/**
 * The representative body color of an icon, for tinting its place/delete puff so
 * the particles read as that object's hue. Averages mid-tone opaque pixels
 * (skipping the dark outline + white highlights these cartoon icons carry) from
 * the already-loaded texture image or a packed icon's cut, drawn small onto a
 * canvas. Cached per icon; returns null until the picture is ready (caller falls
 * back to a default).
 */
const _iconColorCache = new Map<IconArt, number | null>();
export function iconColor(art: IconArt): number | null {
  const cached = _iconColorCache.get(art);
  if (cached !== undefined) return cached;
  const tex = art.frame ? undefined : _iconBaseByUrl.get(art.url);
  const src = art.frame ? iconCut(art) : tex?.baseTexture.valid ? (tex.baseTexture.resource as { source?: CanvasImageSource }).source : undefined;
  if (!src) return null; // not loaded yet — don't cache; retry on the next emit
  const rgb = sampleIconRGB(src);
  const color = rgb ? ((rgb[0] << 16) | (rgb[1] << 8) | rgb[2]) : null;
  _iconColorCache.set(art, color);
  return color;
}
