// Vite plugins that let the web app fetch its first-use files ahead of use.
//
// The worker file manifest: a module worker's chunks exist only in its own bundle, so the page
// cannot name them to prefetch them. `workerFileCollector` runs inside every worker build and
// records each worker entry's output files; `workerFileInjector` runs in the app build, whose chunks
// render after every worker has been bundled, and writes the record over `WORKER_FILES_TOKEN` (the
// value `define` gives `__PETIT_WORKER_FILES__`) as base64 JSON, which survives any string quoting.
//
// The map check's folder: `public/moderation/` keeps stable source names, the build adds the OCR
// engine's files from their packages under `ocr-core/`, and moves the copy Vite writes to
// `dist/moderation/` into `dist/moderation/<content hash>/`. The folder name changes exactly when a
// file in it does, so the host may cache every file under `/moderation/` as immutable;
// `__PETIT_MODERATION_DIR__` carries the folder to the app.
//
// The size manifest: the splash weighs its progress by bytes, so the build lists every file it may
// warm with its size once the output is final, and the development server answers the same path
// from the source tree.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { ASSET_SIZES_FILE, type AssetSizes } from '../src/platform/build/asset-sizes.ts';
import { OCR_CORE_DIR, OCR_CORE_SOURCES } from '../src/pipelines/moderation/map/ocr-core.ts';

export const WORKER_FILES_TOKEN = '__PETIT_WORKER_FILES_TOKEN__';

/** One worker bundle's output, base-relative: its code chunks and its emitted assets. */
export interface WorkerFiles { chunks: string[]; assets: string[] }

const workerFiles = new Map<string, WorkerFiles>();
const SRC = resolve('src');

export function workerFileCollector(): Plugin {
  return {
    name: 'petit:worker-file-collector',
    apply: 'build',
    generateBundle(_options, bundle) {
      const outputs = Object.values(bundle);
      const entry = outputs.find((o) => o.type === 'chunk' && o.isEntry && o.facadeModuleId);
      if (!entry || entry.type !== 'chunk') return;
      const key = relative(SRC, entry.facadeModuleId!.split('?')[0]!).replace(/\\/g, '/');
      workerFiles.set(key, {
        chunks: outputs.filter((o) => o.type === 'chunk').map((o) => o.fileName).sort(),
        assets: outputs.filter((o) => o.type === 'asset').map((o) => o.fileName).sort(),
      });
    },
  };
}

export function workerFileInjector(): Plugin {
  return {
    name: 'petit:worker-file-injector',
    apply: 'build',
    renderChunk(code) {
      if (!code.includes(WORKER_FILES_TOKEN)) return null;
      const record = Object.fromEntries([...workerFiles].sort(([a], [b]) => a.localeCompare(b)));
      return { code: code.replaceAll(WORKER_FILES_TOKEN, Buffer.from(JSON.stringify(record)).toString('base64')), map: null };
    },
  };
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

/** Each OCR engine file's path in the moderation folder, with the package file it is copied from. */
function ocrCoreFilesUnder(modules: string): [string, string][] {
  return Object.entries(OCR_CORE_SOURCES).map(([name, source]) => [`${OCR_CORE_DIR}${name}`, join(modules, source)]);
}

/** `moderation/<first 12 hex of a SHA-256 over every file's path and bytes>/`, the OCR engine's
 *  copied files included. */
export function moderationDir(publicDir = resolve('public'), modules = resolve('node_modules')): string {
  const root = join(publicDir, 'moderation');
  if (!existsSync(root)) return 'moderation/';
  const files: [string, string][] = [
    ...filesUnder(root).map((file): [string, string] => [relative(root, file).replace(/\\/g, '/'), file]),
    ...ocrCoreFilesUnder(modules),
  ];
  const hash = createHash('sha256');
  for (const [path, file] of files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    hash.update(path);
    hash.update('\0');
    hash.update(readFileSync(file));
  }
  return `moderation/${hash.digest('hex').slice(0, 12)}/`;
}

const OCR_CORE_TYPES: Readonly<Record<string, string>> = { js: 'text/javascript', wasm: 'application/wasm' };

/** The OCR engine's files in the moderation folder: emitted into the build's copy, which
 *  `moderationFingerprint` then moves under its hash, and answered by the development server. */
export function ocrCoreFiles(modules = resolve('node_modules')): Plugin {
  const files = ocrCoreFilesUnder(modules);
  return {
    name: 'petit:ocr-core-files',
    configureServer(server) {
      const base = server.config.base.replace(/\/?$/, '/');
      const served = new Map(files.map(([path, file]) => [`${base}moderation/${path}`, file]));
      server.middlewares.use((req, res, next) => {
        const file = served.get(req.url?.split('?')[0] ?? '');
        if (!file) { next(); return; }
        res.setHeader('Content-Type', OCR_CORE_TYPES[file.split('.').pop()!] ?? 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [path, file] of files) this.emitFile({ type: 'asset', fileName: `moderation/${path}`, source: readFileSync(file) });
    },
  };
}

export function moderationFingerprint(dir: string): Plugin {
  let outDir = 'dist';
  return {
    name: 'petit:moderation-fingerprint',
    apply: 'build',
    configResolved(config: ResolvedConfig) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const from = join(outDir, 'moderation');
      if (!existsSync(from) || dir === 'moderation/') return;
      const folder = dir.split('/')[1]!;
      const to = join(from, folder);
      mkdirSync(to, { recursive: true });
      for (const name of readdirSync(from)) if (name !== folder) renameSync(join(from, name), join(to, name));
    },
  };
}

/** Every file under `dir` the page may warm, by its path relative to `dir`, with its size. Pages,
 *  host rules and the manifest itself stay out: the page never warms them. */
export function assetSizes(dir: string): AssetSizes {
  const sizes: Record<string, number> = {};
  for (const file of filesUnder(dir)) {
    const path = relative(dir, file).replace(/\\/g, '/');
    if (path === ASSET_SIZES_FILE || path.startsWith('_') || /\.(html|txt|xml)$/.test(path)) continue;
    sizes[path] = statSync(file).size;
  }
  return Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => a.localeCompare(b)));
}

/** The largest file the production hosts take: Cloudflare Workers static assets and ESA Pages each
 *  refuse a deployment holding a file over 25 MiB, which a local, CI or dev-site build never meets. */
export const HOST_FILE_LIMIT = 25 * 1024 * 1024;

/** Writes `ASSET_SIZES_FILE` over the final web build output and serves it in development, where
 *  the paths are the source tree's (`src/assets/...`) and the public folder's. The build fails on a
 *  file over `fileLimit`, so an oversized asset stops here rather than at a host's deploy. */
export function assetSizeManifest({ fileLimit = HOST_FILE_LIMIT }: { fileLimit?: number } = {}): Plugin {
  let outDir = 'dist';
  let root = process.cwd();
  let publicDir = '';
  return {
    name: 'petit:asset-size-manifest',
    configResolved(config: ResolvedConfig) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
      publicDir = config.publicDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0]?.endsWith(`/${ASSET_SIZES_FILE}`) !== true) { next(); return; }
        const sources = assetSizes(join(root, 'src/assets'));
        const sizes = {
          ...Object.fromEntries(Object.entries(sources).map(([path, size]) => [`src/assets/${path}`, size])),
          ...(publicDir && existsSync(publicDir) ? assetSizes(publicDir) : {}),
        };
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(JSON.stringify(sizes));
      });
    },
    writeBundle: {
      // After every other writer, the moderation folder's move included.
      order: 'post',
      handler() {
        const sizes = assetSizes(outDir);
        const over = Object.entries(sizes).filter(([, size]) => size > fileLimit);
        if (over.length > 0) {
          const list = over.map(([path, size]) => `${path} (${(size / 1048576).toFixed(1)} MiB)`).join(', ');
          throw new Error(`Files over the hosts' ${(fileLimit / 1048576).toFixed(0)} MiB limit: ${list}`);
        }
        writeFileSync(join(outDir, ASSET_SIZES_FILE), JSON.stringify(sizes));
      },
    },
  };
}
