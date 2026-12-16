/**
 * Icon sprites whose textures follow the zoom. Sampling a texture near 1:1 keeps an icon as crisp
 * as the panel's; one fixed level always minifies through trilinear blends at rest zoom, which is
 * uniformly soft on a dense display.
 */
import type * as PIXI from 'pixi.js-legacy';
import type { IconArt } from '../../../assets/icon-urls';
import { getIconTexture, iconLodVersion } from '../draw/icon-texture';

interface LodSprite { sprite: PIXI.Sprite; icon: IconArt; footprintPx: number }

export class IconLod {
  /** By object id, so a removal drops its sprite without a walk over every sprite on the map. */
  private sprites = new Map<string, LodSprite>();
  /** The zoom times resolution and the icon cache version the sprites were last settled at; -1
   *  forces the next update to run (a late icon decode swaps cache entries, `iconLodVersion`). */
  private lastScale = -1;
  private lastVersion = -1;
  /** Sprites added since the last settle. A fresh sprite carries an oversized default texture, so
   *  the next update settles just these: a placement costs its own sprites, and a full sweep runs
   *  only when the scale or the cache version changes. */
  private pending: LodSprite[] = [];

  /** Follows `sprite`, drawn for object `id` over `footprintPx` world px. */
  track(id: string, sprite: PIXI.Sprite, icon: IconArt, footprintPx: number): void {
    const entry = { sprite, icon, footprintPx };
    this.sprites.set(id, entry);
    this.pending.push(entry);
  }

  forget(id: string): void {
    this.sprites.delete(id);
  }

  /** Drops the sprites destroyed without their object's removal passing through `forget`. */
  prune(): void {
    for (const [id, e] of this.sprites) if (e.sprite.destroyed) this.sprites.delete(id);
  }

  /** Swaps the textures to the level matching the live zoom, in device px. A pan calls this with
   *  an unchanged zoom, which settles only the sprites added since. */
  update(zoom: number, resolution: number): void {
    const scale = zoom * resolution;
    const version = iconLodVersion();
    if (scale === this.lastScale && version === this.lastVersion) {
      if (this.pending.length) {
        for (const e of this.pending) this.settle(e, scale);
        this.pending = [];
      }
      return;
    }
    this.lastScale = scale;
    this.lastVersion = version;
    this.pending = [];
    for (const e of this.sprites.values()) this.settle(e, scale);
  }

  private settle(e: LodSprite, scale: number): void {
    if (e.sprite.destroyed) return;
    const w = e.sprite.width, h = e.sprite.height; // the absolute size survives the swap
    const tex = getIconTexture(e.icon, e.footprintPx * scale);
    if (e.sprite.texture !== tex) { e.sprite.texture = tex; e.sprite.width = w; e.sprite.height = h; }
  }
}
