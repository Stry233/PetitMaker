import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { constants as zlib, zstdCompressSync } from 'node:zlib';
import type { Plugin } from 'vite';
import sharp, { type AvifOptions, type WebpOptions } from 'sharp';
import { liteCsp } from '../security/lite-policy.ts';
import type { LiteHost, LiteHostId } from '../src/platform/build/lite-hosts.ts';
import { REMOTE_FILE, REMOTE_FOLDER } from './lite-validation.mts';
import { editionWording } from '../src/legal/edition-wording.ts';
import { encodeModels, type EncodedModel } from '../src/config/catalog/model-codec.ts';
import type { CatalogModel } from '../src/config/catalog/model-spec.ts';
import { FAILURE_WORDS, PILL_LABEL, bootGroundMarkup } from '../src/ui/shell/splash/splash-look.ts';
import type { BootSetup } from '../src/platform/build/boot-ground.ts';
import { PREFS } from '../src/platform/storage/prefs.ts';
import { LOCALES } from '../src/core/model/locale.ts';
import { localeTag } from '../src/i18n/locale-info.ts';
import { loadLocale, loadedTable } from '../src/i18n/translations.ts';
import { splitScript, type BootSplit } from './lite-boot-parts.mts';

/** Images at or below this size share the script; each separate file counts against the ZIP's 200-file limit (`lite-package-core.mts`). */
const INLINE_IMAGE_BYTES = 8 * 1024;
/** The long side Lite ships other PNG artwork at. */
const ARTWORK_PX = 1024;
/** A catalog icon's pixels per footprint cell on its long side, where each icon ships alone, so a larger item
 *  keeps more of its picture; resizing never enlarges, so a source drawn with fewer per cell keeps its own. */
const ICON_PX_PER_CELL = 160;
/** Catalog icons share the script whatever their size, so the package's file count stays flat as the catalog grows. */
const CATALOG_ICON = /\/src\/assets\/icons\/catalog\/([^/]+)\.png$/;
/** The module naming the pictures catalog icons ship as, which a host that packs them replaces. */
export const CATALOG_PICTURES_MODULE = /\/src\/assets\/catalog-icons\.ts$/;
const webpCache = new Map<string, Promise<Buffer>>();

/** How a host's package ships catalog icons packed into atlases. */
export interface IconPacking {
  /** Pixels per footprint cell on the long side: for an icon one cell long, and for a longer one. The
   *  source's own size still caps both; null keeps every icon at its own size. */
  pxPerCell: { single: number; multi: number } | null;
  /** An atlas's width and the most height it grows to, and the clear pixels between icons. */
  sheetPx: number;
  gutter: number;
  webp: WebpOptions;
  /** Also encodes each sheet as AVIF, for engines that decode it; WebP stays the fallback. */
  avif?: AvifOptions;
}

/** The hosts whose package packs catalog icons into atlases; the others ship each icon alone. Xiaohongshu
 *  takes a package of at most 10 MiB: an atlas shares WebP's cost per picture across its icons, and every
 *  Android and iOS WebView decodes WebP. */
const ICON_PACKING: Readonly<Record<LiteHostId, IconPacking | null>> = {
  // Alpha 70 rather than 80 takes about 800 KB off the atlases with no difference seen at 200%.
  xhs: { pxPerCell: { single: 160, multi: 120 }, sheetPx: 1024, gutter: 4, webp: { quality: 75, alphaQuality: 70, effort: 6 } },
  bilibili: null,
};

/** How each host's package encodes every other picture it carries; Xiaohongshu's takes its atlases' colour
 *  quality, since the same 10 MiB holds them. */
const ARTWORK_WEBP: Readonly<Record<LiteHostId, WebpOptions>> = {
  xhs: { quality: 75, alphaQuality: 80, effort: 6 },
  bilibili: { quality: 85, alphaQuality: 100 },
};

/** The hosts whose entry page draws the boot ground and loads the script in parts behind it (`src/lite/boot.js`),
 *  with the masthead it shows, the mainland site's; the others load their one script directly. A part of
 *  about a mebibyte moves the bar some four hundredths. */
const BOOT_GROUND: Readonly<Record<LiteHostId, (BootSplit & { banner: string }) | null>> = {
  xhs: null,
  bilibili: { leastChars: 512, partChars: 1024 * 1024, banner: 'banner-zh.svg' },
};
const BOOT_LOADER = 'boot.js';

/** What the boot ground's loader words it by: the storage keys the editor keeps its language and motion
 *  preference under, and the label and the failure's words in every language `host`'s package carries, in
 *  the order the editor guesses a language by (`platform/storage/prefs.ts`), read from the tables the
 *  loading screen and the editor's own load failure read. */
export async function bootWords(host: LiteHost): Promise<Omit<BootSetup, 'room'>> {
  const locales = LOCALES.filter((locale) => host.locales.includes(locale));
  await Promise.all(locales.map(loadLocale));
  const labels = locales.map((locale) => {
    const table = loadedTable(locale);
    return { locale, tag: localeTag(locale), text: table[PILL_LABEL]!, failed: table[FAILURE_WORDS.reason]!, retry: table[FAILURE_WORDS.action]! };
  });
  return { localeKey: PREFS.locale.key, motionKey: PREFS.motionPref.key, labels };
}

/** Each catalog icon's footprint length in cells and its item's category, by icon name. */
const catalogIcons = (() => {
  let icons: Map<string, { cells: number; category: string }> | undefined;
  return (): Map<string, { cells: number; category: string }> => {
    if (icons) return icons;
    const catalog = join(import.meta.dirname, '..', 'src', 'config', 'catalog');
    icons = new Map();
    for (const folder of readdirSync(catalog, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      for (const name of readdirSync(join(catalog, folder.name)).filter((f) => f.endsWith('.json') && !f.endsWith('.model.json'))) {
        const item = JSON.parse(readFileSync(join(catalog, folder.name, name), 'utf8')) as { icon?: string; category?: string; width?: number; height?: number };
        if (!item.icon || !item.width || !item.height) continue;
        icons.set(item.icon, { cells: Math.max(item.width, item.height, 1), category: item.category ?? folder.name });
      }
    }
    return icons;
  };
})();

/** Lite ships PNG artwork as WebP, capped at `px` on the long side. */
function liteWebp(source: Buffer, options: WebpOptions, px = ARTWORK_PX): Promise<Buffer> {
  const key = `${createHash('sha256').update(source).digest('hex')}@${px}@${JSON.stringify(options)}`;
  let webp = webpCache.get(key);
  if (!webp) {
    webp = sharp(source).resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true }).webp(options).toBuffer();
    webpCache.set(key, webp);
  }
  return webp;
}

/** An icon's rectangle in the atlas stream: its sheet, then x, y, width and height in pixels. */
type IconPlace = [sheet: number, x: number, y: number, w: number, h: number];

/**
 * Packs icons into sheets `sheetPx` wide and at most that tall, in rows `gutter` px apart on both axes.
 * Icons keep the order given; a group starts a row of its own, so one shelf tab's icons fill a run of
 * sheets of their own, shared only at its ends. Each sheet is trimmed to what it holds.
 */
function packIconSheets(
  icons: readonly { name: string; group: string; w: number; h: number }[], sheetPx: number, gutter: number,
): { sheets: { w: number; h: number }[]; places: Map<string, IconPlace> } {
  const sheets = [{ w: 0, h: 0 }];
  const places = new Map<string, IconPlace>();
  let x = 0, y = 0, rowH = 0;
  let group: string | undefined;
  for (const icon of icons) {
    if (x > 0 && (icon.group !== group || x + icon.w > sheetPx)) { y += rowH + gutter; x = 0; rowH = 0; }
    group = icon.group;
    if (y > 0 && y + icon.h > sheetPx) { sheets.push({ w: 0, h: 0 }); y = 0; }
    const sheet = sheets.length - 1;
    places.set(icon.name, [sheet, x, y, icon.w, icon.h]);
    sheets[sheet] = { w: Math.max(sheets[sheet]!.w, x + icon.w), h: Math.max(sheets[sheet]!.h, y + icon.h) };
    x += icon.w + gutter;
    rowH = Math.max(rowH, icon.h);
  }
  return { sheets, places };
}

/** Code-unit order, the same on every machine, so the package's bytes are. */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every catalog icon packed into WebP atlases, and AVIF ones where `packing.avif` asks: each sheet's bytes and
 *  size, and each icon's place. Icons are grouped by their item's category, the shelf tab that shows them,
 *  tallest first within each. */
export async function catalogAtlases(
  packing: IconPacking,
): Promise<{ sheets: { webp: Buffer; avif?: Buffer; w: number; h: number }[]; frames: Record<string, IconPlace> }> {
  const folder = join(import.meta.dirname, '..', 'src', 'assets', 'icons', 'catalog');
  const cellsOf = catalogIcons();
  const icons = await Promise.all(readdirSync(folder).filter((f) => f.endsWith('.png')).sort().map(async (file) => {
    const name = file.slice(0, -'.png'.length);
    const known = cellsOf.get(name);
    const cells = known?.cells ?? 1;
    const perCell = packing.pxPerCell;
    const side = perCell ? Math.min(packing.sheetPx, Math.ceil(cells * (cells > 1 ? perCell.multi : perCell.single))) : packing.sheetPx;
    const { data, info } = await sharp(readFileSync(join(folder, file)))
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { name, group: known?.category ?? '', w: info.width, h: info.height, data };
  }));
  icons.sort((a, b) => byText(a.group, b.group) || b.h - a.h || b.w - a.w || byText(a.name, b.name));
  const { sheets, places } = packIconSheets(icons, packing.sheetPx, packing.gutter);
  const encoded = await Promise.all(sheets.map(async (size, sheet) => {
    const members = icons.filter((icon) => places.get(icon.name)![0] === sheet);
    const raw = await sharp({ create: { width: size.w, height: size.h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite(members.map((icon) => {
        const [, left, top] = places.get(icon.name)!;
        return { input: icon.data, raw: { width: icon.w, height: icon.h, channels: 4 as const }, left, top };
      }))
      .raw().toBuffer();
    const picture = () => sharp(raw, { raw: { width: size.w, height: size.h, channels: 4 } });
    const [webp, avif] = await Promise.all([picture().webp(packing.webp).toBuffer(), packing.avif ? picture().avif(packing.avif).toBuffer() : undefined]);
    return { webp, ...(avif ? { avif } : {}), ...size };
  }));
  const frames: Record<string, IconPlace> = {};
  for (const icon of [...icons].sort((a, b) => byText(a.name, b.name))) frames[icon.name] = places.get(icon.name)!;
  return { sheets: encoded, frames };
}

/** Decides inlining on the converted WebP bytes; PNG sources are often several times their WebP size. A host
 *  that packs catalog icons loads their atlases in place of `src/assets/catalog-icons.ts`: the sheets ship as
 *  pictures in `REMOTE_FOLDER`, as the web build's do, which the art recovery loads again when the container
 *  serves them from afar and one fails; a host's upload check reads long base64 in a script as a secret. */
function liteInlineWebpPlugin(packing: IconPacking | null, artwork: WebpOptions): Plugin {
  let atlases: ReturnType<typeof catalogAtlases> | undefined;
  return {
    name: 'petit-lite-inline-webp',
    apply: 'build',
    enforce: 'pre',
    async load(id) {
      if (packing && CATALOG_PICTURES_MODULE.test(id.split('?')[0]!)) {
        const { sheets, frames } = await (atlases ??= catalogAtlases(packing));
        const sizes = sheets.map(({ webp, w, h }) => `{ url: import.meta.ROLLUP_FILE_URL_${this.emitFile({ type: 'asset', name: 'catalog-atlas.webp', source: webp })}, w: ${w}, h: ${h} }`);
        return `export const CATALOG_PICTURES = { files: {}, sheets: [${sizes.join(', ')}], frames: ${JSON.stringify(frames)} };`;
      }
      const file = /^([^?\0]+\.png)(?:\?url)?$/i.exec(id)?.[1];
      if (!file) return null;
      const icon = CATALOG_ICON.exec(file)?.[1];
      const cells = icon ? catalogIcons().get(icon)?.cells : undefined;
      const webp = await liteWebp(readFileSync(file), artwork, cells ? Math.ceil(cells * ICON_PX_PER_CELL) : ARTWORK_PX);
      if (!icon && webp.length > INLINE_IMAGE_BYTES) return null;
      return `export default ${JSON.stringify(`data:image/webp;base64,${webp.toString('base64')}`)};`;
    },
  };
}

/** Loads each document in the offline edition's own words, so the web edition's never reach the package. */
function liteDocumentWordingPlugin(): Plugin {
  return {
    name: 'petit-lite-document-wording',
    enforce: 'pre',
    load(id) {
      const file = /^([^?\0]+\.md)\?raw$/.exec(id)?.[1];
      return file ? `export default ${JSON.stringify(editionWording(readFileSync(file, 'utf8'), true))};` : null;
    },
  };
}

const SOURCE = join(import.meta.dirname, '..', 'src');
const UNPACK = JSON.stringify(join(SOURCE, 'platform', 'build', 'packed-json.ts'));
/** JSON modules Lite ships packed (`litePackedJsonPlugin`), by path inside `src/`. */
const PACKED_JSON = ['assets/moderation/political-index.json', 'assets/moderation/lexicon-index.json'];

/** zstd's smallest window, 1 KiB, as a power of two. */
const ZSTD_MIN_WINDOW_LOG = 10;

/** Packs JSON text for `src/platform/build/packed-json.ts:unpackJson`: one zstd frame, as base64. Its window is
 *  the content's own size, so the frame is one segment and unpacking allocates no more than the text. */
export function packJson(json: string): string {
  const bytes = Buffer.from(json, 'utf8');
  const frame = zstdCompressSync(bytes, { pledgedSrcSize: bytes.length, params: {
    [zlib.ZSTD_c_compressionLevel]: 19,
    [zlib.ZSTD_c_windowLog]: Math.max(ZSTD_MIN_WINDOW_LOG, Math.ceil(Math.log2(Math.max(bytes.length, 1)))),
  } });
  // Bit 5 of the frame header descriptor is the single-segment flag.
  if (!(frame[4]! & 0x20)) throw new Error('A packed frame must hold its content in one segment');
  return frame.toString('base64');
}

/** What a module that unpacks imports, and the expression giving the value `json` holds; a module's code runs
 *  when it is first imported, so the value unpacks then. */
const UNPACK_IMPORT = `import { unpackJson } from ${UNPACK};\n`;
const unpacked = (json: string): string => `unpackJson(${JSON.stringify(packJson(json))})`;

/** Lite ships the JSON modules `PACKED_JSON` names packed, their text unchanged, so a reader parses the same value. */
function litePackedJsonPlugin(): Plugin {
  const PREFIX = '\0petit-lite-packed:';
  const files = new Set(PACKED_JSON.map((file) => join(SOURCE, file)));
  return {
    name: 'petit-lite-packed-json',
    apply: 'build',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.endsWith('.json')) return null;
      const file = (await this.resolve(source, importer, { ...options, skipSelf: true }))?.id;
      // A virtual id not ending in .json, so the JSON plugin leaves the module this one writes alone.
      return file && files.has(file) ? `${PREFIX}${file.slice(0, -'.json'.length)}` : null;
    },
    load(id) {
      return id.startsWith(PREFIX) ? `${UNPACK_IMPORT}export default ${unpacked(readFileSync(`${id.slice(PREFIX.length)}.json`, 'utf8'))};\n` : null;
    },
  };
}

/** The folder whose `*.model.json` sidecars `src/config/catalog/models.ts` loads. */
const MODEL_CATALOG = join(SOURCE, 'config', 'catalog');
const MODEL_CODEC = JSON.stringify(join(MODEL_CATALOG, 'model-codec.ts'));
const MESH_TABLE = 'petit-lite-mesh-table';
const MODEL_BODIES = 'petit-lite-model-bodies';
const MODEL_PREFIX = '\0petit-lite-model:';

/** Every model sidecar under `MODEL_CATALOG`, keyed by its path inside it, in name order. */
function readSidecars(): Map<string, CatalogModel> {
  const files = readdirSync(MODEL_CATALOG, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.model.json')).sort();
  return new Map(files.map((f) => [f.split(sep).join('/'), JSON.parse(readFileSync(join(MODEL_CATALOG, f), 'utf8')) as CatalogModel]));
}

/** Lite ships the model sidecars in the compact form of `src/config/catalog/model-codec.ts`, packed: one
 *  module holds the shared mesh table and one every sidecar's encoded body as JSON text, and each sidecar's
 *  own module decodes its body, so each item's model still loads apart, as `models.ts` asks. */
export function liteModelPlugin(): Plugin {
  let encoded: { table: string; bodies: EncodedModel[]; index: Map<string, number> } | undefined;
  const encode = () => {
    if (!encoded) {
      const sidecars = readSidecars();
      const { table, models } = encodeModels([...sidecars.values()]);
      encoded = { table, bodies: models, index: new Map([...sidecars.keys()].map((name, i) => [name, i])) };
    }
    return encoded;
  };
  return {
    name: 'petit-lite-models',
    apply: 'build',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source === MESH_TABLE || source === MODEL_BODIES) return `\0${source}`;
      if (!source.endsWith('.model.json')) return null;
      const file = (await this.resolve(source, importer, { ...options, skipSelf: true }))?.id;
      if (!file?.startsWith(MODEL_CATALOG + sep)) return null;
      // A virtual id not ending in .json, so the JSON plugin leaves the module this one writes alone.
      return `${MODEL_PREFIX}${relative(MODEL_CATALOG, file).split(sep).join('/').slice(0, -'.json'.length)}`;
    },
    load(id) {
      if (id === `\0${MESH_TABLE}`) return `${UNPACK_IMPORT}import { meshTable } from ${MODEL_CODEC};\nexport default meshTable(${unpacked(JSON.stringify(encode().table))});\n`;
      // Bodies stay JSON text until their item loads, so a load parses only its own.
      if (id === `\0${MODEL_BODIES}`) return `${UNPACK_IMPORT}export default ${unpacked(JSON.stringify(encode().bodies.map((body) => JSON.stringify(body))))};\n`;
      if (!id.startsWith(MODEL_PREFIX)) return null;
      const name = `${id.slice(MODEL_PREFIX.length)}.json`;
      const index = encode().index.get(name);
      if (index === undefined) this.error(`No model sidecar ${name} in the Lite mesh table`);
      return `import meshes from ${JSON.stringify(MESH_TABLE)};\nimport bodies from ${JSON.stringify(MODEL_BODIES)};\nimport { decodeModel } from ${MODEL_CODEC};\nexport default decodeModel(JSON.parse(bodies[${index}]), meshes);\n`;
    },
  };
}

export function liteBuildPlugin(host: LiteHost): Plugin[] {
  return [
    liteInlineWebpPlugin(ICON_PACKING[host.id], ARTWORK_WEBP[host.id]),
    liteDocumentWordingPlugin(), liteModelPlugin(), litePackedJsonPlugin(), liteShellPlugin(host),
  ];
}

/** The package's file name for the host's album script (`LiteHost.albumScript`). */
const ALBUM_SCRIPT = 'album-tap.js';

function liteShellPlugin(host: LiteHost): Plugin {
  // A host's SDK runs ahead of the app, so its bridge stands before the app's first line.
  const sdk = host.sdkScript ? `<script src="${host.sdkScript}"></script>` : '';
  const boot = BOOT_GROUND[host.id];
  let development = false;
  let preview = false;
  const assets = new Map<string, Buffer>();
  /** The script files the boot ground's loader fetches, the app's own last. */
  const bootFiles: string[] = [];
  return {
    name: 'petit-lite',
    config(_config, env) {
      // ResolvedConfig does not carry isPreview; the config hook's environment does.
      preview = env.isPreview === true;
      return { build: {
        assetsInlineLimit(filePath: string, content: Buffer) {
          // Fonts remain local files.
          return /\.(?:png|jpe?g|gif|webp|svg)$/i.test(filePath) && content.length <= INLINE_IMAGE_BYTES;
        },
        // Pictures go where the container may serve them from afar; the entry script, its stylesheet and the clipper stay in the root.
        rolldownOptions: { output: {
          entryFileNames: '[name]-[hash].js',
          chunkFileNames: '[name]-[hash].js',
          assetFileNames: ({ names }: { names: string[] }) => `${REMOTE_FILE.test(names[0] ?? '') ? REMOTE_FOLDER : ''}[name]-[hash][extname]`,
        } },
      } };
    },
    configResolved(config) {
      development = config.command === 'serve' && !preview;
      for (const file of ['logo-256.png', 'banner.svg', 'banner-zh.svg']) assets.set(file, readFileSync(join(config.root, 'public', file)));
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split('?')[0]?.slice(1) ?? '';
        const asset = assets.get(file);
        if (!asset) return next();
        res.setHeader('Content-Type', file.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
        res.end(asset);
      });
    },
    async generateBundle(_options, bundle) {
      const replacements = new Map<string, string>();
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type !== 'asset' || !name.endsWith('.png')) continue;
        const source = typeof item.source === 'string' ? Buffer.from(item.source) : item.source;
        const webp = await liteWebp(Buffer.from(source), ARTWORK_WEBP[host.id]);
        const next = name.replace(/\.png$/, '.webp');
        delete bundle[name];
        this.emitFile({ type: 'asset', fileName: next, source: webp });
        replacements.set(name, next);
      }
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        for (const [before, after] of replacements) item.code = item.code.split(before.slice(before.lastIndexOf('/') + 1)).join(after.slice(after.lastIndexOf('/') + 1));
      }
      if (boot) {
        for (const item of Object.values(bundle)) {
          if (item.type !== 'chunk' || !item.isEntry) continue;
          const split = splitScript(item.code, boot);
          item.code = split.code;
          for (const part of split.parts) this.emitFile({ type: 'asset', fileName: part.fileName, source: part.code });
          bootFiles.push(...split.parts.map((part) => part.fileName), item.fileName);
        }
        this.emitFile({ type: 'asset', fileName: BOOT_LOADER, source: readFileSync('src/lite/boot.js') });
      }
      this.emitFile({ type: 'asset', fileName: 'compat.js', source: readFileSync('src/lite/compat.js') });
      if (host.albumScript) this.emitFile({ type: 'asset', fileName: ALBUM_SCRIPT, source: readFileSync(host.albumScript) });
      for (const [fileName, source] of assets) this.emitFile({ type: 'asset', fileName, source });
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        for (const id of Object.keys(item.modules)) {
          if (/\/node_modules\/(?:onnxruntime|@tensorflow|tesseract|nsfwjs|quickjs-emscripten|@jitl)|\/src\/agent\/(?:providers|session)\/|\/src\/.*\.worker\.[cm]?[jt]s/.test(id)) {
            this.error(`Unsupported module in Lite: ${id}`);
          }
        }
      }
    },
    // Vite discovers the entry as a module; the emitted bundle is a single classic IIFE.
    async writeBundle(options) {
      const path = join(options.dir!, 'index.html');
      let html = readFileSync(path, 'utf8').replace('<body>', `<body><script src="./compat.js"></script>${host.albumScript ? `<script src="./${ALBUM_SCRIPT}"></script>` : ''}`).replace(/ type="module"/g, ' defer').replace(/ crossorigin/g, '').replace(/<link rel="modulepreload"[^>]*>/g, '');
      if (boot) {
        // The loader fetches the app's script in the page's place, after the root it renders into stands.
        const files = bootFiles.map((name) => ({ name, bytes: statSync(join(options.dir!, name)).size }));
        html = html.replace(/<script defer src="[^"]*"><\/script>/, '').replace('</body>', `${bootGroundMarkup(`./${boot.banner}`, files, await bootWords(host))}<script src="./${BOOT_LOADER}"></script></body>`);
      }
      writeFileSync(path, html.replace(/<script\b/, `${sdk}<script`));
    },
    transformIndexHtml: {
      order: 'pre',
      handler: () => `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${development ? `<meta http-equiv="Content-Security-Policy" content="${liteCsp(host.sdkScript).replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("connect-src 'none'", "connect-src 'self' ws: wss:")}">${sdk}` : ''}<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Crect width=%2732%27 height=%2732%27 rx=%278%27 fill=%27%2374914a%27/%3E%3Cpath d=%27M8 24V8h9a6 6 0 0 1 0 12h-4v4zM13 12v4h4a2 2 0 0 0 0-4z%27 fill=%27%23fdfbe0%27/%3E%3C/svg%3E"><title>PetitMaker (Lite)</title><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#dfe7b5}button:disabled{opacity:.5;cursor:default}img[data-art-missing]{background:rgba(128,128,128,.16);color:transparent}#root{position:absolute;top:0;right:0;bottom:0;left:0;width:100%;height:100%}[data-lite-focus-fallback][data-focus-source="keyboard"] :focus{outline:3px solid var(--focus-ring,#fb923c)!important;outline-offset:2px!important;box-shadow:0 0 0 7px var(--focus-halo,transparent)}[data-lite-focus-fallback][data-focus-source="pointer"] :focus,[data-lite-focus-fallback][data-focus-source="program"] :focus{outline:none!important}</style></head><body>${development && host.albumScript ? `<script src="/${host.albumScript}"></script>` : ''}<div id="root"></div><script type="module" src="${host.containerStorage ? '/src/lite/main-container.tsx' : '/src/lite/main.tsx'}"></script></body></html>`,
    },
  };
}
