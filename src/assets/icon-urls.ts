/*
 * Resolves icon basenames to the pictures they draw from: chrome icons (`icons/ui/`) through one Vite
 * glob, each a picture of its own, and catalog item icons through `catalog-icons.ts`, where a build may
 * pack them into atlases. Shared by the UI and both renderers, so all draw from the one table. Lookup
 * is by basename, so the subfolder layout is transparent to callers (basenames are unique across
 * folders).
 */
import { CATALOG_PICTURES } from './catalog-icons';
import { decodesAvif } from '../platform/device/image-format';
import { byBasename } from './by-basename';

/** Where a packed icon stands in its atlas, in the atlas's pixels, with the atlas's own size. */
export interface IconFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly sheetW: number;
  readonly sheetH: number;
}

/** An icon as something to draw: the whole picture at `url`, or the part of it `frame` marks. There
 *  is one object per packed icon and one per whole picture, so a cache may key by it. */
export interface IconArt {
  readonly url: string;
  readonly frame?: IconFrame;
}

const uiModules = import.meta.glob('./icons/ui/**/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const ARTS = new Map<string, IconArt>();
const wholeByUrl = new Map<string, IconArt>();
const whole = (url: string): IconArt => {
  let art = wholeByUrl.get(url);
  if (!art) { art = { url }; wholeByUrl.set(url, art); }
  return art;
};
for (const [name, url] of byBasename(uiModules, '.png')) ARTS.set(name, whole(url));
for (const name in CATALOG_PICTURES.files) ARTS.set(name, whole(CATALOG_PICTURES.files[name]!));
/** Whether the atlases' frames are in `ARTS`: added at the first lookup, after the boot's AVIF probe has
 *  answered (`main.tsx`), so every frame draws from the one format this engine reads. */
let framed = false;

function arts(): Map<string, IconArt> {
  if (framed) return ARTS;
  framed = true;
  const avif = decodesAvif();
  for (const name in CATALOG_PICTURES.frames) {
    const [sheet, x, y, w, h] = CATALOG_PICTURES.frames[name]!;
    const { url, avif: avifUrl, w: sheetW, h: sheetH } = CATALOG_PICTURES.sheets[sheet]!;
    ARTS.set(name, { url: avif && avifUrl ? avifUrl : url, frame: { x, y, w, h, sheetW, sheetH } });
  }
  return ARTS;
}

/** What the icon `name` draws: a whole picture, or a frame of an atlas. */
export function iconArt(name: string): IconArt | undefined {
  return arts().get(name);
}

/** The address of an icon that is a whole picture, for an element that shows it as one; undefined for
 *  a packed icon, which only `iconArt` draws. Chrome icons are never packed, so this reads no frame and
 *  may run as a module loads, before the AVIF probe answers. */
export function iconUrl(name: string): string | undefined {
  const art = ARTS.get(name);
  return art && !art.frame ? art.url : undefined;
}

/** The address of the built-in planet `templateId`'s own icon; undefined where it has none. */
export function planetIconUrl(templateId: string): string | undefined {
  return iconUrl(`planet-${templateId}`);
}

/** Every picture an icon draws from, each once: whole icons and atlases alike. */
export function allIconUrls(): string[] {
  return [...new Set([...arts().values()].map((art) => art.url))];
}
