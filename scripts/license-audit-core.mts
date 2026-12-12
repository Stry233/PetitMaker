// The license-audit pipeline's shared functions: the lockfile's production-dependency closure,
// per-package metadata and license-file discovery, and the notices and tree rendering. Tests import
// it without the CLI (`license-audit.mts`, whose header says why a main-module guard cannot do that
// under `vite-node`), so nothing here runs on import or exits the process. `auditPackages`,
// `writeLicenseTree`, `filesEqual`, `writeTextFile` and `fileExists` touch the filesystem; the rest
// are pure.
//
// auditPackages and writeLicenseTree name license files by path and never print their contents;
// writeLicenseTree copies bytes with fs.copyFile rather than reading and re-writing text.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LockPackageInfo {
  version?: string;
  license?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dev?: boolean;
}

export interface LockJson {
  name?: string;
  version?: string;
  lockfileVersion?: number;
  packages: Record<string, LockPackageInfo>;
}

export interface ClosureEntry {
  /** Import/package name, e.g. "react" or "@anthropic-ai/sdk". */
  name: string;
  /** Path key into lock.packages, e.g. "node_modules/react". */
  path: string;
  version: string;
}

export interface PackageAudit {
  name: string;
  version: string;
  license: string;
  author: string;
  homepage: string;
  /** Absolute path to the first LICENSE / LICENCE / COPYING file found, if any. */
  licenseFile?: string;
  /** Absolute path to a shipped NOTICE file, if any. */
  noticeFile?: string;
}

export interface FontEntry {
  /** Directory name under licenses/. */
  dirName: string;
  displayName: string;
  license: string;
  copyright: string;
  source: string;
  /** One-line finding on whether subsetting/modification is permitted, cited from the license text. */
  subsettingFinding: string;
  /**
   * Optional one-line note on Reserved Font Name (RFN) compliance for a Modified Version
   * (OFL-1.1 clause 3: a Modified Version may not use the original's Reserved Font Name
   * without written permission).
   */
  rfnCompliance?: string;
}

// ---------------------------------------------------------------------------
// computeClosure — pure, no fs access. Walks root `dependencies` (never
// `devDependencies`) recursively through each resolved package's own
// `dependencies` (never its devDependencies), using node_modules nested-first
// resolution order (deepest ancestor first, then each ancestor up to the root).
// ---------------------------------------------------------------------------

function candidatePaths(fromPath: string, name: string): string[] {
  const candidates: string[] = [];
  let path = fromPath;
  while (true) {
    const base = path === '' ? '' : `${path}/`;
    candidates.push(`${base}node_modules/${name}`);
    if (path === '') break;
    const idx = path.lastIndexOf('/node_modules/');
    path = idx === -1 ? '' : path.slice(0, idx);
  }
  return candidates;
}

function resolvePackagePath(lock: LockJson, fromPath: string, name: string): string | undefined {
  for (const candidate of candidatePaths(fromPath, name)) {
    if (lock.packages[candidate]) return candidate;
  }
  return undefined;
}

/**
 * Runtime dependency closure: root `dependencies` (from package-lock.json's `packages[""]`),
 * followed recursively through each package's own `dependencies` — devDependencies (root or
 * nested) are never walked, so dev-only tooling (vitest, typescript, …) never enters the set
 * unless a production package itself depends on it (which would be unusual and is not special-cased).
 */
export function computeClosure(lock: LockJson): ClosureEntry[] {
  const root = lock.packages?.[''] ?? {};
  const seen = new Map<string, ClosureEntry>();
  const queue: Array<{ name: string; fromPath: string }> = Object.keys(root.dependencies ?? {}).map(
    (name) => ({ name, fromPath: '' })
  );

  while (queue.length > 0) {
    const { name, fromPath } = queue.shift()!;
    const path = resolvePackagePath(lock, fromPath, name);
    if (!path || seen.has(path)) continue;
    const pkg = lock.packages[path];
    if (!pkg) continue;
    seen.set(path, { name, path, version: pkg.version ?? '' });
    for (const depName of Object.keys(pkg.dependencies ?? {})) {
      queue.push({ name: depName, fromPath: path });
    }
  }

  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------------------
// auditPackages — reads node_modules/<path>/package.json + the first LICENSE*-like
// file per closure entry, off this repo's own node_modules.
// ---------------------------------------------------------------------------

function normalizeLicense(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    if ('type' in raw && typeof (raw as { type?: unknown }).type === 'string') {
      return (raw as { type: string }).type;
    }
  }
  if (Array.isArray(raw)) {
    const parts = raw
      .map((entry) => (typeof entry === 'string' ? entry : (entry as { type?: string })?.type))
      .filter((v): v is string => typeof v === 'string');
    if (parts.length > 0) return parts.join(' OR ');
  }
  return '';
}

function normalizeAuthor(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as { name?: string; email?: string; url?: string };
    const parts = [obj.name, obj.email && `<${obj.email}>`, obj.url && `(${obj.url})`].filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
  }
  return '';
}

function findFirstMatch(dir: string, prefixes: string[]): string | undefined {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return undefined;
  }
  for (const prefix of prefixes) {
    const hit = entries
      .filter((f) => f.toUpperCase().startsWith(prefix))
      .sort()
      .find((f) => {
        try {
          return statSync(join(dir, f)).isFile();
        } catch {
          return false;
        }
      });
    if (hit) return join(dir, hit);
  }
  return undefined;
}

export function auditPackages(closure: ClosureEntry[], opts: { rootDir?: string } = {}): PackageAudit[] {
  const rootDir = opts.rootDir ?? process.cwd();
  return closure.map((entry) => {
    const pkgDir = join(rootDir, entry.path);
    let pkgJson: Record<string, unknown> = {};
    try {
      pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    } catch {
      // package.json missing/unreadable (shouldn't happen with a real install) — fall back
      // to lockfile-known version below, empty metadata otherwise.
    }
    // clipper-lib omits license files from its npm tarball; its source headers also credit JSBN.
    const supplement = entry.name === 'clipper-lib' ? {
      license: 'BSL-1.0 AND LicenseRef-JSBN',
      author: 'Angus Johnson, Timo, Tom Wu',
      homepage: 'https://github.com/junmer/clipper-lib',
      licenseFile: join(rootDir, 'licenses', 'clipper-lib', 'LICENSE'),
    } : undefined;
    const licenseFile = findFirstMatch(pkgDir, ['LICENSE', 'LICENCE', 'COPYING']);
    const noticeFile = findFirstMatch(pkgDir, ['NOTICE']);
    return {
      name: entry.name,
      version: typeof pkgJson.version === 'string' ? pkgJson.version : entry.version,
      license: normalizeLicense(pkgJson.license ?? pkgJson.licenses),
      author: normalizeAuthor(pkgJson.author),
      homepage: typeof pkgJson.homepage === 'string' ? pkgJson.homepage : '',
      licenseFile,
      noticeFile,
      ...supplement,
    };
  });
}

// ---------------------------------------------------------------------------
// Fonts section (static — fonts aren't npm packages, their license texts are
// fetched/verified manually; see licenses/{noto-sans-sc,quicksand}/LICENSE).
// ---------------------------------------------------------------------------

export const FONT_ENTRIES: FontEntry[] = [
  {
    dirName: 'noto-sans-sc',
    displayName: 'Noto Sans SC (shipped as PW Sans SC)',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    copyright:
      'Copyright 2014-2021 Adobe ([https://www.adobe.com/](https://www.adobe.com/)), with Reserved Font Name "Source"',
    source:
      '[https://github.com/google/fonts/tree/main/ofl/notosanssc](https://github.com/google/fonts/tree/main/ofl/notosanssc) ' +
      '(NotoSansSC[wght].ttf, Version 2.004)',
    subsettingFinding:
      'Permitted. The OFL-1.1 grant ("Permission is hereby granted... to use, study, copy, merge, embed, ' +
      'modify, redistribute, and sell modified and unmodified copies of the Font Software") covers subsetting as ' +
      'a Modified Version, subject to condition 3) not reusing the Reserved Font Name on a modified copy.',
    rfnCompliance:
      'The shipped files src/assets/fonts/PWSansSC-*.woff2 are a Modified Version: the variable font cut into ' +
      'slices over weights 400 to 900, with proportional curly quotes, a narrower multiplication sign and a ' +
      'baseline ellipsis. They are named "PW Sans SC" in their name tables and in this project\'s CSS, a name ' +
      'that holds neither the Reserved Font Name "Source" nor the upstream family name; every file keeps the ' +
      'copyright and licence strings.',
  },
  {
    dirName: 'quicksand',
    displayName: 'Quicksand',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    copyright:
      'Copyright 2011 The Quicksand Project Authors ' +
      '([https://github.com/andrew-paglinawan/QuicksandFamily](https://github.com/andrew-paglinawan/QuicksandFamily)), ' +
      'with Reserved Font Name "Quicksand"',
    source:
      '[https://github.com/google/fonts/blob/main/ofl/quicksand/OFL.txt](https://github.com/google/fonts/blob/main/ofl/quicksand/OFL.txt)',
    subsettingFinding:
      'Permitted. The OFL-1.1 grant ("Permission is hereby granted... to use, study, copy, merge, embed, ' +
      'modify, redistribute, and sell modified and unmodified copies of the Font Software") covers subsetting as ' +
      'a Modified Version, subject to condition 3) not reusing the Reserved Font Name on a modified copy.',
    rfnCompliance:
      'The shipped files are a Modified Version (variable→static instancing) and have been renamed to ' +
      '"PW Rounded Sans" in their name tables and in this project\'s CSS, in compliance with OFL-1.1 clause 3 ' +
      '(no reuse of the Reserved Font Name "Quicksand" on a Modified Version).',
  },
  {
    dirName: 'mgopen-helvetiker',
    displayName: 'MgOpen Helvetiker Bold (typeface.json for the 3D legend)',
    license: 'MgOpen font license (permissive; the Font Software may not be sold by itself)',
    copyright: 'Copyright (c) 2004 by MAGENTA Ltd.',
    source:
      '[https://github.com/mrdoob/three.js/tree/r169/examples/fonts](https://github.com/mrdoob/three.js/tree/r169/examples/fonts) ; ' +
      'original: [MgOpen typefaces (archived)](https://web.archive.org/web/20050528114140/https://ellak.gr/fonts/mgopen/index.en)',
    subsettingFinding:
      'Permitted. The license grants reproduction, modification and distribution of the Font Software; ' +
      'this project ships src/assets/fonts/legend-bold.typeface.json, the 37 glyphs of three.js r169\'s Helvetiker Bold typeface ' +
      'the legend draws (A to Z, 0 to 9 and "?"), with outlines, advances, metrics, copyright and license text unchanged. ' +
      'A modified copy may not be distributed under the "MgOpen" name, and the font may not be sold by itself.',
    rfnCompliance:
      'The subset is a modified copy and is renamed "PW Legend" in its family and font names, none of which contains "MgOpen".',
  },
];

export interface VendoredEntry {
  /** Directory name under licenses/. */
  dirName: string;
  displayName: string;
  license: string;
  copyright: string;
  source: string;
  /** What of ours it is vendored into, so a reader can find it. */
  usedIn: string;
  /** Rights the license does not convey. Trademarks are the usual one. */
  rightsNotGranted: string;
}

// ---------------------------------------------------------------------------
// Vendored assets (static — copied into the source tree rather than installed,
// so the lockfile closure above cannot see them at all).
// ---------------------------------------------------------------------------

export const VENDORED_ENTRIES: VendoredEntry[] = [
  {
    dirName: 'coffee-and-fun-data', displayName: 'Coffee & Fun Chinese vocabulary', license: 'MIT',
    copyright: 'Copyright (c) Robert James Gabriel / Coffee & Fun LLC',
    source: '[Upstream package](https://github.com/coffee-and-fun/google-profanity-words)',
    usedIn: 'Chinese vocabulary from @coffeeandfun/google-profanity-words 3.0.7, normalized and converted to fingerprints in src/assets/moderation/lexical-index.json. The Node.js loader is not bundled.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'nsfwjs-model', displayName: 'NSFWJS MobileNetV2 model', license: 'MIT',
    copyright: 'Copyright (c) 2019 Infinite Red, Inc.',
    source: '[NSFWJS source and models](https://github.com/infinitered/nsfwjs)',
    usedIn: 'MobileNetV2 weights from nsfwjs 4.4.0, decoded from base64 into public/moderation/nsfw/weights.bin; the manifest shard path was renamed.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'tessdata-fast', displayName: 'Tesseract fast language models', license: 'Apache-2.0',
    copyright: 'Tesseract contributors',
    source: '[Tesseract language data](https://github.com/tesseract-ocr/tessdata_fast)',
    usedIn: 'English, Simplified Chinese and Traditional Chinese LSTM data at 87416418657359cb625c412a48b6e1d6d41c29bd, gzip-compressed under public/moderation/ocr/.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'zhin-sensitive-filter', displayName: 'Zhin sensitive-filter vocabulary', license: 'MIT',
    copyright: 'Copyright (c) 2025 凉菜',
    source: '[Upstream source](https://github.com/zhinjs/zhin)',
    usedIn: 'Selected political and homophone categories from @zhin.js/sensitive-filter 2.0.1; normalized, deduplicated and converted to fingerprints in src/assets/moderation/political-index.json.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'konsheng-sensitive-lexicon', displayName: 'Konsheng Sensitive-lexicon', license: 'MIT',
    copyright: 'Copyright (c) 2024~2099 Konsheng',
    source: '[Upstream source](https://github.com/konsheng/Sensitive-lexicon)',
    usedIn: 'Vocabulary files categorized by upstream file name, normalized and converted to fingerprints in src/assets/moderation/political-index.json together with the collection regex rules; file hashes, categories and the corroboration rule are recorded in src/assets/moderation/provenance.json.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'jieba-dict', displayName: 'jieba Chinese dictionary', license: 'MIT',
    copyright: 'Copyright (c) 2013 Sun Junyi',
    source: '[Upstream source](https://github.com/fxsjy/jieba)',
    usedIn: 'Han words and corpus frequencies from jieba/dict.txt at 67fa2e36e72f69d9134b8a1037b83fbb070b9775, pruned and log-scaled into src/assets/moderation/lexicon-index.json for word segmentation; provenance in src/assets/moderation/lexicon-provenance.json.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'sensitive-stop-words', displayName: 'sensitive-stop-words political category', license: 'Apache-2.0',
    copyright: 'fwwdn and sensitive-stop-words contributors',
    source: '[Upstream source](https://github.com/fwwdn/sensitive-stop-words)',
    usedIn: 'Selected category at a7d06bb1c321e669943b6841570d9da6dad8ce2b; normalized, deduplicated and converted to fingerprints in src/assets/moderation/political-index.json.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'sensitive-word-data', displayName: 'sensitive-word-data political category', license: 'Apache-2.0',
    copyright: 'houbb and sensitive-word-data contributors',
    source: '[Upstream source](https://github.com/houbb/sensitive-word-data)',
    usedIn: 'Selected category at fe6fc2921836217b8c90619db81b24af8b22d80f; filtered to phrases with at least three Han characters, normalized and converted to fingerprints in src/assets/moderation/political-index.json.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'pinyin-pro-data', displayName: 'pinyin-pro derived pronunciation data', license: 'MIT',
    copyright: 'Copyright (c) 2022-present zh-lx',
    source: '[Upstream source](https://github.com/zh-lx/pinyin-pro)',
    usedIn: 'Tone-free character readings and phrase pronunciation fingerprints derived from pinyin-pro 3.29.3 in src/assets/moderation/political-index.json; no pinyin-pro runtime is bundled.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'opencc-data', displayName: 'OpenCC conversion data bundled by opencc-js', license: 'Apache-2.0',
    copyright: 'OpenCC and opencc-data contributors',
    source: '[opencc-js third-party notices](https://github.com/nk2028/opencc-js/blob/main/THIRD_PARTY_LICENSES.md)',
    usedIn: 'Traditional-to-Simplified Chinese conversion of analysis copies in the image text review worker. The source text is preserved.',
    rightsNotGranted: 'No trademark rights or claim of endorsement.',
  },
  {
    dirName: 'lobe-icons',
    displayName: 'Lobe Icons (AI/LLM provider brand marks)',
    license: 'MIT',
    copyright: 'Copyright (c) 2023 LobeHub',
    source: '[https://github.com/lobehub/lobe-icons](https://github.com/lobehub/lobe-icons)',
    usedIn:
      'Single-colour provider silhouettes inlined as SVG path data in ' +
      '`src/assets/agent/provider-logos.tsx`, drawn into the README\'s supported-provider figure ' +
      '(`docs/media/providers.png`) so a reader can see which platforms the assistant connects to.',
    rightsNotGranted:
      'The MIT grant covers the icon collection, NOT the brand marks it depicts. Every provider ' +
      'name and logo is a trademark of its respective owner, reproduced here nominatively for ' +
      'identification only; no affiliation, sponsorship or endorsement is implied. Upstream states ' +
      'the same and advises reviewing each brand\'s own trademark guidelines before bundling.',
  },
];

// ---------------------------------------------------------------------------
// Rendering + writing
// ---------------------------------------------------------------------------

function escapeCell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function renderNoticesMarkdown(
  audits: PackageAudit[],
  fonts: FontEntry[] = FONT_ENTRIES,
  vendored: VendoredEntry[] = VENDORED_ENTRIES,
): string {
  const lines: string[] = [];
  lines.push('# Third-Party Notices');
  lines.push('');
  lines.push(
    'This project includes the following third-party open-source packages, resolved from the ' +
      'installed `package-lock.json` runtime dependency closure. **Generated by `scripts/license-audit.mts` ' +
      '(`npm run legal:licenses`). Do not hand-edit; regenerate instead.** Full upstream license texts are ' +
      'copied verbatim under `licenses/<package>/LICENSE`.'
  );
  lines.push('');
  lines.push('| Package | Version | License | Copyright / Author | Homepage |');
  lines.push('|---|---|---|---|---|');
  const sorted = [...audits].sort((a, b) => a.name.localeCompare(b.name));
  for (const a of sorted) {
    lines.push(
      `| ${escapeCell(a.name)} | ${escapeCell(a.version)} | ${escapeCell(a.license) || '—'} | ` +
        `${escapeCell(a.author) || '—'} | ${a.homepage ? escapeCell(a.homepage) : '—'} |`
    );
  }
  lines.push('');
  lines.push('## Fonts');
  lines.push('');
  lines.push(
    'Fonts are not npm packages and are not part of the lockfile closure above; their license texts are ' +
      'fetched and verified manually (never paraphrased) and recorded here.'
  );
  lines.push('');
  for (const f of fonts) {
    lines.push(`### ${f.displayName}`);
    lines.push('');
    lines.push(`- License: ${f.license}`);
    lines.push(`- Copyright: ${f.copyright}`);
    lines.push(`- Source: ${f.source}`);
    lines.push(`- Full text: \`licenses/${f.dirName}/LICENSE\``);
    lines.push(`- Subsetting permitted: ${f.subsettingFinding}`);
    if (f.rfnCompliance) lines.push(`- RFN compliance: ${f.rfnCompliance}`);
    lines.push('');
  }
  if (vendored.length) {
    lines.push('## Vendored assets');
    lines.push('');
    lines.push(
      'These are copied into the source tree rather than installed, so they are not part of the ' +
        'lockfile closure above and no dependency audit can discover them. Their license texts are ' +
        'fetched and verified manually and recorded here.'
    );
    lines.push('');
    for (const v of vendored) {
      lines.push(`### ${v.displayName}`);
      lines.push('');
      lines.push(`- License: ${v.license}`);
      lines.push(`- Copyright: ${v.copyright}`);
      lines.push(`- Source: ${v.source}`);
      lines.push(`- Full text: \`licenses/${v.dirName}/LICENSE\``);
      lines.push(`- Used in: ${v.usedIn}`);
      lines.push(`- Rights NOT granted: ${v.rightsNotGranted}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

/** Relative (to the license-tree root) paths this audit set would produce, e.g. "react/LICENSE". */
export function expectedLicenseTreeFiles(audits: PackageAudit[]): string[] {
  const files: string[] = [];
  for (const a of audits) {
    if (a.licenseFile) files.push(join(a.name, 'LICENSE'));
    if (a.noticeFile) files.push(join(a.name, 'NOTICE'));
  }
  return files.sort();
}

export async function writeLicenseTree(audits: PackageAudit[], destRoot: string): Promise<void> {
  for (const a of audits) {
    const pkgDest = join(destRoot, a.name);
    if (a.licenseFile) {
      mkdirSync(pkgDest, { recursive: true });
      const target = join(pkgDest, 'LICENSE');
      if (resolve(a.licenseFile) !== resolve(target)) await copyFile(a.licenseFile, target);
    }
    if (a.noticeFile) {
      mkdirSync(pkgDest, { recursive: true });
      await copyFile(a.noticeFile, join(pkgDest, 'NOTICE'));
    }
  }
}

export function filesEqual(a: string, b: string): boolean {
  try {
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

export function writeTextFile(path: string, contents: string): void {
  writeFileSync(path, contents, 'utf8');
}

export function fileExists(path: string): boolean {
  return existsSync(path);
}
