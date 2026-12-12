/**
 * The shipped font files as `fonts.css` and `sans-sc.css` declare them, and their registration on the
 * page. The web app registers them from script instead of importing the stylesheets so that a cold
 * visit can fetch its interface art first: text laid out under a registered face requests that face's
 * file at once, ahead of images. Development harnesses still import `fonts.css` directly.
 */
import accentCss from './fonts.css?raw';
import cjkCss from './sans-sc.css?raw';

const FILES = import.meta.glob('./*.woff2', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

interface FontFile {
  family: string;
  /** One weight, or the two ends of a variable file's range. */
  weight: string;
  /** The `font-display` the stylesheet declares (`swap` when it declares none). */
  display: FontDisplay;
  /** The file's served URL. */
  url: string;
  /** The characters the file holds, as the stylesheet's `unicode-range`: the browser downloads the file
   *  only for text that shows one of them. A face without one serves every character. */
  unicodeRange?: string;
}

/** One `@font-face` block read into a face, or null when the block lacks a family, weight or a shipped
 *  file: a stylesheet written another way loses that face, never the page's boot. */
function readFace(block: string): FontFile | null {
  const family = /font-family:\s*'([^']+)'/.exec(block)?.[1];
  const weight = /font-weight:\s*(\d+(?:\s+\d+)?)/.exec(block)?.[1];
  const file = /url\('\.\/([^']+)'\)/.exec(block)?.[1];
  const url = file === undefined ? undefined : FILES[`./${file}`];
  const display = (/font-display:\s*([a-z]+)/.exec(block)?.[1] ?? 'swap') as FontDisplay;
  const unicodeRange = /unicode-range:\s*([^;]+);/.exec(block)?.[1]?.trim();
  return family && weight && url ? { family, weight, display, url, ...(unicodeRange ? { unicodeRange } : {}) } : null;
}

/** Every face the stylesheets declare, with its file's served URL. */
export const FONT_FILES: readonly FontFile[] = [...`${cjkCss}\n${accentCss}`.matchAll(/@font-face\s*\{([^}]+)\}/g)]
  .map(([, block]) => readFace(block!))
  .filter((face): face is FontFile => face !== null);

/** Each ranged face's code point spans, as sorted `[first, last]` pairs, read once. */
const spans = new Map<string, readonly (readonly [number, number])[]>();

function spansOf(range: string): readonly (readonly [number, number])[] {
  let read = spans.get(range);
  if (!read) {
    read = range.split(',').map((part) => {
      const [first, last] = part.trim().slice(2).split('-');
      return [parseInt(first!, 16), parseInt(last ?? first!, 16)] as const;
    });
    spans.set(range, read);
  }
  return read;
}

/** The faces among `files` that text made of `codePoints` downloads: every unranged face, and each
 *  ranged one holding at least one of them. */
export function facesShowing(files: readonly FontFile[], codePoints: ReadonlySet<number>): FontFile[] {
  return files.filter(({ unicodeRange }) => {
    if (!unicodeRange) return true;
    const ranges = spansOf(unicodeRange);
    for (const point of codePoints) {
      let low = 0;
      let high = ranges.length - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const [first, last] = ranges[mid]!;
        if (point < first) high = mid - 1;
        else if (point > last) low = mid + 1;
        else return true;
      }
    }
    return false;
  });
}

/** The descriptors a face is made with. */
function descriptors({ weight, display, unicodeRange }: FontFile): FontFaceDescriptors {
  return { weight, display, ...(unicodeRange ? { unicodeRange } : {}) };
}

/** The faces registered on this page, by file URL: the one record of which faces exist and are
 *  loading, so no caller fetches a registered face's file beside the browser's own load. */
const registered = new Map<string, FontFace>();

function fontFacesSupported(): boolean {
  return typeof document !== 'undefined' && typeof FontFace !== 'undefined' && typeof document.fonts?.add === 'function';
}

/** Registers `files` (every face by default) on the page, each once; a ranged face's file downloads
 *  when text first shows one of its characters. A browser without the FontFace API keeps the fallback
 *  families of the stack. */
export function installFontFaces(files: readonly FontFile[] = FONT_FILES): void {
  if (!fontFacesSupported()) return;
  for (const file of files) {
    const { family, url } = file;
    if (registered.has(url)) continue;
    const face = new FontFace(family, `url(${JSON.stringify(url)}) format('woff2')`, descriptors(file));
    registered.set(url, face);
    document.fonts.add(face);
  }
}

/** Registers `file`'s face from its already downloaded `bytes`, unless it is registered: a face made
 *  from a URL makes some engines (QQ Browser, Android WebViews, iOS) download the file again rather
 *  than reuse the copy in the HTTP cache. The engine keeps its own copy, so the caller drops `bytes`. */
export function installFontFaceFromBytes(file: FontFile, bytes: Uint8Array<ArrayBuffer>): void {
  if (!fontFacesSupported() || registered.has(file.url)) return;
  const face = new FontFace(file.family, bytes, descriptors(file));
  registered.set(file.url, face);
  document.fonts.add(face);
}

/** Whether `file`'s face is registered on the page (and so loads, or has loaded, through the browser). */
export function fontFaceRegistered(file: FontFile): boolean {
  return registered.has(file.url);
}

/** Loads `file`'s registered face, joining a load already running; whether it loaded. An unregistered
 *  face answers false without fetching anything. */
export async function loadFontFace(file: FontFile): Promise<boolean> {
  const face = registered.get(file.url);
  if (!face) return false;
  try { await face.load(); return true; } catch { return false; }
}
