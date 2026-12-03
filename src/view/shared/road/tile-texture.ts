/*
 * The one normalization from a path item's icon to its map texture.
 *
 * The wiki tile art is a rounded-corner 128px square: usable as-is on a card, not as a repeating
 * fill (transparent corners would punch holes at every cell boundary). Both renderers take the
 * same crop: ROAD_TEXTURE_INSET px cut from each edge (clears the corner arcs and their
 * anti-aliased fringe), resampled back to a 128px power-of-two canvas so repeat wrapping works
 * everywhere, WebGL1 included.
 *
 * The inset is a measured number, not a geometric one: the art's transparent margin is wider than
 * its corner radius and varies per tile (some carry whole transparent rows along an edge). Measured
 * over the 25 shipped icons, 15 is the smallest crop with no translucent texel left anywhere; 16
 * ships, one pixel clear of the worst tile.
 */
import type { IconArt } from '../../../assets/icon-urls';
import { loadIconPicture, type IconPicture } from '../icon/icon-picture';

export const ROAD_TEXTURE_SIZE = 128;
const ROAD_TEXTURE_INSET = 16;

const cache = new Map<IconArt, HTMLCanvasElement>();
/** Redraw subscribers: "this icon now has art, draw the surfaces again". Run on success only. */
const waiting = new Map<IconArt, Array<() => void>>();
/** Readiness waiters (`roadTileReady`): "this icon is settled, one way or the other". */
const settling = new Map<IconArt, Array<() => void>>();

/**
 * One load is over. A redraw subscriber hears about it only when there is art to redraw with; a
 * readiness waiter hears either way, since what it is waiting for is the answer.
 *
 * A failure is not remembered. Nothing is left to say an icon is hopeless, so the next ask starts a
 * fresh load (`icon-picture.ts` says when that loads anything): one blocked request (an ad blocker, a
 * CDN blip) must not flatten that material for the rest of the session. It is also why a failure leaves
 * the redraw subscribers unrun — a redraw with nothing to draw with re-asks at once, and that pair would
 * spin a failing icon once per frame.
 */
function settle(art: IconArt, tile: HTMLCanvasElement | null): void {
  const subs = waiting.get(art) ?? [];
  waiting.delete(art);
  const readied = settling.get(art) ?? [];
  settling.delete(art);
  if (tile) {
    cache.set(art, tile);
    for (const cb of subs) cb();
  }
  for (const cb of readied) cb();
}

/** The crop of `picture`, the icon's own picture or its cut from an atlas, or null without a 2D context. */
function crop(picture: IconPicture): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = ROAD_TEXTURE_SIZE;
  c.height = ROAD_TEXTURE_SIZE;
  const g = c.getContext('2d');
  if (!g) return null;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const i = ROAD_TEXTURE_INSET * (picture.width / ROAD_TEXTURE_SIZE);
  g.drawImage(picture, i, i, picture.width - 2 * i, picture.height - 2 * i, 0, 0, ROAD_TEXTURE_SIZE, ROAD_TEXTURE_SIZE);
  return c;
}

export function roadTileCanvas(art: IconArt, onReady?: () => void): HTMLCanvasElement | undefined {
  const hit = cache.get(art);
  if (hit) return hit;
  const subs = waiting.get(art);
  if (subs) {
    if (onReady) subs.push(onReady);
    return undefined;
  }
  waiting.set(art, onReady ? [onReady] : []);
  void loadIconPicture(art).then((picture) => settle(art, picture && crop(picture)));
  return undefined;
}

/**
 * Resolves once this icon's tile art is croppable, or once that load has failed.
 *
 * The editor never needs it: a surface drawn in its colour redraws when the art lands. A capture is
 * one synchronous pass with no later frame, so a path material whose art has not decoded would be
 * photographed flat — the candidate cards' roads, drawn in a colour the map never shows. It resolves
 * on a failure as much as on a success: a capture may end up flat, but it must never hang.
 */
export function roadTileReady(art: IconArt): Promise<void> {
  return new Promise((resolve) => {
    if (cache.has(art)) { resolve(); return; }
    // Registered before the load is asked for, so nothing can settle between the two.
    const readied = settling.get(art);
    if (readied) readied.push(resolve);
    else settling.set(art, [resolve]);
    roadTileCanvas(art);
  });
}

/** Test hook. */
export function __resetRoadTileCache(): void {
  cache.clear();
  waiting.clear();
  settling.clear();
}
