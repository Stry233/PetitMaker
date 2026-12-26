import * as PIXI from 'pixi.js-legacy';
import type { IconArt } from '../../../assets/icon-urls';
import { holdFailedImage } from '../../../platform/async/art-retry';
import { frameCanvas, iconCut, loadIconPicture, onLateCuts, type IconPicture } from '../../shared/icon/icon-picture';
import { sampleIconRGB } from '../../shared/icon/icon-sampling';

const _iconTexCache = new Map<string, PIXI.Texture>();
/** Full-size source texture per icon URL — the LOD cache above keys by `url@bucket`,
 *  so colour sampling needs its own url-keyed handle to the loaded image. */
const _iconBaseByUrl = new Map<string, PIXI.Texture>();

/** Gives a scratch canvas's pixels back at once; left alone they stay until the canvas is collected. */
function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** The size `steppedDownscale` draws a picture `w` by `h` at for `target`. */
function downscaledSize(w: number, h: number, target: number): { w: number; h: number } {
  const scale = target / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** Stepped-halving downscale: repeatedly halve on a canvas until <= 2x target,
 *  then draw at target with high-quality smoothing. One box-filter step per
 *  octave beats a single big GPU/canvas downscale (no shimmer, no mush) and
 *  works identically on WebGL1/Canvas2D where npot mipmaps are unavailable.
 *  The halving steps' canvases are added to `steps`, for a caller that empties them
 *  once the result has been read: WebKit draws one canvas onto another late, and a
 *  step emptied before then leaves a different picture. */
function steppedDownscale(img: IconPicture, target: number, steps?: HTMLCanvasElement[]): HTMLCanvasElement {
  let src: IconPicture = img;
  let w = src.width, h = src.height;
  while (Math.max(w, h) > target * 2) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w / 2)); c.height = Math.max(1, Math.round(h / 2));
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    steps?.push(c);
    src = c; w = c.width; h = c.height;
  }
  const size = downscaledSize(img.width, img.height, target);
  const out = document.createElement('canvas');
  out.width = size.w;
  out.height = size.h;
  const g = out.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, out.width, out.height);
  return out;
}

/**
 * A texture source that keeps no canvas once it is uploaded: a restored context or a texture unloaded
 * while idle draws it again from the icon's picture. It is drawn when the texture is made, as a level's
 * canvas always was, so the zoom step pays for the drawing and a pan that brings the icon on screen only
 * uploads; that first picture goes with its upload, or when the texture is unloaded unseen. The
 * Canvas2D renderer draws from `source` on every frame, so there the picture is kept.
 */
class RedrawnResource extends PIXI.Resource {
  private kept: HTMLCanvasElement | null = null;
  /** The picture drawn when the texture was made, until its first upload. */
  private ahead: HTMLCanvasElement | null;

  /** `draw` adds the scratch canvases it drew through to the list it is given. */
  constructor(width: number, height: number, private readonly draw: (scratch?: HTMLCanvasElement[]) => HTMLCanvasElement) {
    super(width, height);
    this.ahead = draw();
  }

  get source(): HTMLCanvasElement {
    this.kept ??= this.ahead ?? this.draw();
    this.ahead = null;
    return this.kept;
  }

  override upload(renderer: PIXI.Renderer, baseTexture: PIXI.BaseTexture, glTexture: PIXI.GLTexture): boolean {
    const upload = (canvas: HTMLCanvasElement): boolean => PIXI.BaseImageResource.prototype.upload.call(this, renderer, baseTexture, glTexture, canvas);
    if (this.kept) return upload(this.kept);
    const scratch: HTMLCanvasElement[] = [];
    const canvas = this.ahead ?? this.draw(scratch);
    this.ahead = null;
    const uploaded = upload(canvas);
    // Only now: the upload has read the picture, so nothing drawn from these is still owed.
    releaseCanvas(canvas);
    for (const step of scratch) releaseCanvas(step);
    return uploaded;
  }

  /** Lets go of the picture drawn ahead of an upload that never came. */
  forget(): void {
    if (this.ahead) releaseCanvas(this.ahead);
    this.ahead = null;
  }

  override dispose(): void {
    this.forget();
    this.kept = null;
  }
}

/** `picture` scaled to `bucket` px on its long side as a texture that keeps no copy of its own. */
function downscaledTexture(picture: IconPicture, bucket: number): PIXI.Texture {
  const size = downscaledSize(picture.width, picture.height, bucket);
  return new PIXI.Texture(new PIXI.BaseTexture(new RedrawnResource(size.w, size.h, (scratch) => steppedDownscale(picture, bucket, scratch))));
}

/** How many sprites draw each icon texture, as the layers that follow the zoom report them. */
const drawnBy = new Map<PIXI.BaseTexture, number>();
/** The textures no reported sprite draws any more; the next sweep unloads those still unused. */
const idle = new Set<PIXI.BaseTexture>();
/** How long an unused texture keeps its GPU copy, so a zoom that crosses a level and comes back uploads nothing. */
const IDLE_MS = 4000;
let sweep: ReturnType<typeof setTimeout> | undefined;

/** Unloads the GPU copy of every texture left unused; one drawn again later uploads again from its source. */
function unloadIdle(): void {
  sweep = undefined;
  for (const base of idle) {
    if (base.destroyed) continue;
    base.dispose();
    if (base.resource instanceof RedrawnResource) base.resource.forget();
  }
  idle.clear();
}

/** Reports a sprite that now draws `tex`. */
export function holdIconTexture(tex: PIXI.Texture): void {
  const base = tex.baseTexture;
  drawnBy.set(base, (drawnBy.get(base) ?? 0) + 1);
  idle.delete(base);
}

/** Reports that a sprite held on `tex` draws it no more. */
export function dropIconTexture(tex: PIXI.Texture): void {
  const base = tex.baseTexture as PIXI.BaseTexture | null;
  if (!base) return;
  const left = (drawnBy.get(base) ?? 1) - 1;
  if (left > 0) { drawnBy.set(base, left); return; }
  drawnBy.delete(base);
  idle.add(base);
  sweep ??= setTimeout(unloadIdle, IDLE_MS);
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
      const lod = downscaledTexture(src, bucket);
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
    tex = iconSampling(downscaledTexture(cut, bucket));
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
