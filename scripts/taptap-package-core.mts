/**
 * The TapTap game tool package: the web edition's TapTap build (`PETIT_WEB_HOST=taptap`) in one ZIP, and
 * the check every such ZIP passes before it leaves a build.
 *
 * TapTap's upload page takes a ZIP of at most 300 MB (`file.size / 1024 / 1024 <= 300`) that unpacks to
 * exactly one folder holding `index.html`, and serves the folder from a path of its own, so every file
 * the page loads is reached by a relative path. The check reads the archive's own bytes, central
 * directory included, and returns every rule an archive breaks.
 */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { strFromU8, unzipSync, zipSync, type Zippable } from 'fflate';

/** The largest ZIP the upload page accepts, in bytes. */
export const TAPTAP_MAX_ZIP_BYTES = 300 * 1024 * 1024;
/** The one folder the ZIP unpacks to. */
export const TAPTAP_FOLDER = 'petitmaker';
/** The archive's name for a release version. */
export const taptapArchiveName = (version: string): string => `petitmaker-taptap-${version}.zip`;

/** File names the package keeps to: letters, digits, dots, dashes and underscores, read alike on every
 *  file system and URL. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** What a build never ships: system and editor litter, version control, installs, keys and source maps. */
const LITTER = /(?:^|\/)(?:\.[^/]*|__MACOSX|node_modules|Thumbs\.db|desktop\.ini)(?:\/|$)|\.(?:map|pem|key|crt|log)$/i;
/** Formats already compressed, stored as they are. */
const STORED = /\.(?:png|jpe?g|webp|avif|gif|mp4|webm|woff2?|gz|gzip|zip|onnx|bin)$/i;
/** Text the check reads for addresses. */
const TEXT = /\.(?:html?|css|m?js|json|webmanifest|svg)$/i;

/** The build folder's files as the archive lays them out: each under `folder`, in name order, at a
 *  fixed time, so one build always gives one archive. */
export function createTapTapArchive(files: Record<string, Uint8Array>, folder = TAPTAP_FOLDER): Uint8Array {
  const zippable: Zippable = {};
  for (const name of Object.keys(files).sort()) {
    zippable[`${folder}/${name}`] = [files[name]!, { level: STORED.test(name) ? 0 : 6 }];
  }
  return zipSync(zippable, { mtime: new Date(1980, 0, 1) });
}

/** One entry of a ZIP's central directory. */
interface CentralEntry { name: string; directory: boolean; symlink: boolean; size: number }

/** The central directory of `zip`, read from its end record; throws where the archive is unreadable. */
function centralDirectory(zip: Uint8Array): CentralEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) throw new Error('no end of central directory record');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('ZIP64 archives are not read');
  const entries: CentralEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error(`central directory entry ${i} is damaged`);
    const madeBy = view.getUint16(at + 4, true) >> 8;
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const external = view.getUint32(at + 38, true);
    const name = strFromU8(zip.subarray(at + 46, at + 46 + nameLength));
    // Unix hosts (3) keep the file mode in the high half of the external attributes.
    const symlink = madeBy === 3 && ((external >>> 16) & 0o170000) === 0o120000;
    entries.push({ name, directory: name.endsWith('/'), symlink, size });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The facts a check reports beside its findings. */
export interface TapTapCheck {
  bytes: number;
  sha256: string;
  files: number;
  unpackedBytes: number;
  folder: string | null;
  problems: string[];
}

/** Addresses in `text`, a file named `name`, that the package's page loads: HTML and SVG attributes,
 *  CSS `url()` and `@import`, a manifest's icons and start. */
function loadedAddresses(name: string, text: string): string[] {
  const found: string[] = [];
  if (/\.(?:html?|svg)$/i.test(name)) {
    // Anchors navigate rather than load, so only the attributes a page fetches count.
    for (const match of text.matchAll(/<(script|link|img|source|video|audio|iframe|embed|object|image|use)\b[^>]*?\s(?:src|href|xlink:href|poster|data)\s*=\s*(["'])(.*?)\2/gis)) {
      if (match[1]!.toLowerCase() === 'link' && /\brel\s*=\s*["']?(?:canonical|alternate)\b/i.test(match[0])) continue;
      found.push(match[3]!);
    }
    for (const match of text.matchAll(/\ssrcset\s*=\s*(["'])(.*?)\1/gis)) found.push(...match[2]!.split(',').map((part) => part.trim().split(/\s+/)[0]!));
  }
  if (/\.(?:css|html?|svg)$/i.test(name)) {
    for (const match of text.matchAll(/url\(\s*(["']?)([^"')]*)\1\s*\)/gi)) found.push(match[2]!);
    for (const match of text.matchAll(/@import\s+(["'])(.*?)\1/gi)) found.push(match[2]!);
  }
  if (/\.webmanifest$|manifest\.json$/i.test(name)) {
    const manifest = JSON.parse(text) as { start_url?: string; scope?: string; icons?: { src?: string }[] };
    found.push(...[manifest.start_url, manifest.scope, ...(manifest.icons ?? []).map((icon) => icon.src)].filter((v): v is string => typeof v === 'string'));
  }
  return found.filter((address) => address !== '' && !address.startsWith('#') && !/^(?:data|blob|about|javascript|mailto|tel):/i.test(address));
}

/** Addresses in a script that name a file of its own package: relative paths into the package's folders,
 *  and any root-relative path, which would leave the package's folder. */
function scriptAddresses(text: string, topFolders: readonly string[]): { relative: string[]; rooted: string[] } {
  const folders = topFolders.map((folder) => folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const relative = [...text.matchAll(new RegExp(`["'\`](\\./(?:${folders})/[^"'\`\\s?#]+)`, 'g'))].map((m) => m[1]!);
  const rooted = [...text.matchAll(new RegExp(`["'\`](/(?:${folders})/[^"'\`\\s?#]*)`, 'g'))].map((m) => m[1]!);
  return { relative, rooted };
}

/** Every rule of TapTap's ZIP specification and preview checklist that `zip` breaks, with its facts. */
export function checkTapTapZip(zip: Uint8Array): TapTapCheck {
  const problems: string[] = [];
  const report = (folder: string | null, files = 0, unpackedBytes = 0): TapTapCheck => ({
    bytes: zip.length, sha256: createHash('sha256').update(zip).digest('hex'), files, unpackedBytes, folder, problems,
  });
  if (zip.length > TAPTAP_MAX_ZIP_BYTES) problems.push(`the ZIP is ${zip.length} bytes, over the ${TAPTAP_MAX_ZIP_BYTES}-byte upload limit`);
  let entries: CentralEntry[];
  let contents: Record<string, Uint8Array>;
  try {
    entries = centralDirectory(zip);
    contents = unzipSync(zip);
  } catch (error) {
    problems.push(`the ZIP cannot be read: ${(error as Error).message}`);
    return report(null);
  }

  const seen = new Set<string>();
  const folded = new Map<string, string>();
  for (const entry of entries) {
    const { name } = entry;
    if (seen.has(name)) problems.push(`${name} appears twice`);
    seen.add(name);
    if (entry.symlink) problems.push(`${name} is a symbolic link`);
    if (/^(?:\/|[A-Za-z]:)/.test(name) || name.includes('\\')) problems.push(`${name} is an absolute or Windows path`);
    const parts = name.replace(/\/$/, '').split('/');
    if (parts.some((part) => part === '..' || part === '.' || part === '')) problems.push(`${name} leaves or repeats its folder`);
    if (LITTER.test(name)) problems.push(`${name} is not part of a built page (system litter, version control, keys or a source map)`);
    else if (parts.some((part) => !SAFE_NAME.test(part))) problems.push(`${name} has a name outside letters, digits, dots, dashes and underscores`);
    const lower = name.toLowerCase();
    if (folded.has(lower) && folded.get(lower) !== name) problems.push(`${name} and ${folded.get(lower)} differ only in case`);
    folded.set(lower, name);
  }

  const files = entries.filter((entry) => !entry.directory);
  const tops = new Set(entries.map((entry) => entry.name.split('/')[0]!));
  const loose = files.filter((entry) => !entry.name.includes('/'));
  if (loose.length) problems.push(`files stand at the ZIP's root beside the folder: ${loose.map((entry) => entry.name).join(', ')}`);
  if (tops.size !== 1) problems.push(`the ZIP holds ${tops.size} top-level entries, not exactly one folder: ${[...tops].slice(0, 5).join(', ')}`);
  const folder = tops.size === 1 && !loose.length ? [...tops][0]! : null;
  if (folder && !(`${folder}/index.html` in contents)) problems.push(`${folder}/ has no index.html in its first level`);
  if (folder && Object.keys(contents).some((name) => /(?:^|\/)index\.html$/.test(name) && name.split('/').length > 2 && !name.startsWith(`${folder}/`))) {
    problems.push('an index.html stands outside the one folder');
  }
  const unpackedBytes = Object.values(contents).reduce((sum, bytes) => sum + bytes.length, 0);
  if (!folder) return report(null, files.length, unpackedBytes);

  // Inside the folder: every address the page loads resolves to a file of the package, by its exact case.
  const prefix = `${folder}/`;
  const packaged = new Set(Object.keys(contents).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)));
  const topFolders = [...new Set([...packaged].filter((name) => name.includes('/')).map((name) => name.split('/')[0]!))];
  const resolves = (from: string, address: string): boolean => {
    const path = decodeURIComponent(address.split(/[?#]/)[0]!);
    const target = posix.normalize(posix.join(posix.dirname(from), path));
    return !target.startsWith('..') && (packaged.has(target) || [...packaged].some((name) => name.startsWith(`${target.replace(/\/$/, '')}/`)));
  };
  for (const name of packaged) {
    if (!TEXT.test(name)) continue;
    const text = strFromU8(contents[`${prefix}${name}`]!);
    if (/(?:https?:)?\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?\//i.test(text) && !/\.m?js$/.test(name)) {
      problems.push(`${name} points at a development server`);
    }
    for (const address of loadedAddresses(name, text)) {
      if (/^(?:[a-z][\w+.-]*:)?\/\//i.test(address)) problems.push(`${name} loads ${address} from outside the package`);
      else if (address.startsWith('/')) problems.push(`${name} loads the root-relative ${address}, which leaves the package's folder`);
      else if (!resolves(name, address)) problems.push(`${name} loads ${address}, which the package does not hold by that exact name`);
    }
    if (/\.m?js$/.test(name)) {
      const { relative, rooted } = scriptAddresses(text, topFolders);
      for (const address of new Set(rooted)) problems.push(`${name} names the root-relative ${address}, which leaves the package's folder`);
      // Workers and chunks name files beside them as `./name`; the rest name a path from the page.
      for (const address of new Set(relative)) {
        if (!resolves(name, address) && !resolves('index.html', address)) problems.push(`${name} names ${address}, which the package does not hold by that exact name`);
      }
      for (const match of text.matchAll(/(?:\bimport\s*\(|\bfrom\s*|\bimportScripts\s*\()\s*["'`]((?:[a-z][\w+.-]*:)?\/\/[^"'`]+)/gi)) {
        problems.push(`${name} imports ${match[1]} from outside the package`);
      }
    }
  }
  return report(folder, files.length, unpackedBytes);
}
