import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { LOCALES, isLocale, type Locale } from '../src/core/model/locale.ts';
import type { LiteHost, LiteHostId } from '../src/platform/build/lite-hosts.ts';

/** Build-time adapters keep unavailable dependencies out of the offline graph. */
const liteAliases = [
  { find: /^.*\/providers-list$/, replacement: resolve('src/ui/lite/providers-list.ts') },
  { find: /^pixi\.js-legacy$/, replacement: resolve('src/view/map2d/pixi-lite.ts') },
  { find: /^.*\/edition-surfaces$/, replacement: resolve('src/ui/lite/edition-surfaces.tsx') },
  { find: /^.*\/reel-files$/, replacement: resolve('src/ui/lite/tour-reel-files.ts') },
  { find: /^.*\/edition-review$/, replacement: resolve('src/editor/review/edition-review-lite.ts') },
  // The text check's worker, named by its own folder `pipelines/moderation/text/run/` and by the pipeline's doors.
  { find: /^\.(?:\/text\/run)?\/reviewer$/, replacement: resolve('src/pipelines/moderation/text/run/reviewer-lite.ts') },
  { find: /^.*\/use-stylize-versions$/, replacement: resolve('src/ui/lite/use-stylize-versions.ts') },
  { find: /^.*\/edition-help$/, replacement: resolve('src/ui/lite/edition-help.tsx') },
  { find: /^.*\/glyph\/decode-async$/, replacement: resolve('src/io/share/glyph/decode-async-lite.ts') },
  { find: /^.*\/record-compress$/, replacement: resolve('src/io/storage/record-compress-lite.ts') },
  { find: /^.*\/candidate-pool$/, replacement: resolve('src/tools/generation/run/candidate-pool-lite.ts') },
  { find: /^.*\/scene-world-builder$/, replacement: resolve('src/editor/sandbox/scene-world-builder-lite.ts') },
  { find: /^.*\/plan-in-worker$/, replacement: resolve('src/tools/repair/plan-in-worker-lite.ts') },
  { find: /^.*\/planet\/PlanetImportWindow$/, replacement: resolve('src/ui/lite/planet-import-window.tsx') },
  { find: /^.*\/clipper-loader$/, replacement: resolve('src/view/shared/road/clipper-loader-lite.ts') },
  // The Web Locks API, which a Lite host's package may not name; Lite keeps one map and locks none.
  { find: /^.*\/tab-locks$/, replacement: resolve('src/platform/async/tab-locks-lite.ts') },
  // A tab opened for a stored map: Lite keeps one map, and a Lite host's package may not open a window.
  { find: /^.*\/page-address$/, replacement: resolve('src/platform/device/tab/page-address-lite.ts') },
  // Where the page runs, read from the agent by names of other platforms' apps, which a host refuses in its package.
  { find: /^.*\/web-host-place$/, replacement: resolve('src/platform/host/web-host-place-lite.ts') },
  // The preset maps' files and pictures: Lite keeps one map and offers no preset.
  { find: /^.*\/map-preset-files$/, replacement: resolve('src/assets/map-preset-files-lite.ts') },
  { find: /^.*\/map-preset-pictures$/, replacement: resolve('src/assets/map-preset-pictures-lite.ts') },
];

/** Each Lite host's own adapters, ahead of the shared ones; a host without an entry uses the modules as written. */
const LITE_HOST_ALIASES: Readonly<Record<LiteHostId, readonly { find: RegExp; replacement: string }[]>> = {
  xhs: [
    { find: /^.*\/host-bridge$/, replacement: resolve('src/platform/host/host-bridge-xhs.ts') },
  ],
  bilibili: [
    { find: /^.*\/host-deliveries$/, replacement: resolve('src/editor/export/delivery/host-deliveries-bilibili.ts') },
    { find: /^.*\/host-bridge$/, replacement: resolve('src/platform/host/host-bridge-bilibili.ts') },
    // Typed text is checked once committed, which keeps to the Toy SDK check's rate limit.
    { find: /^.*\/edition-review$/, replacement: resolve('src/editor/review/edition-review-bilibili.ts') },
    // The entry page draws the boot ground, which the app clears once it has rendered.
    { find: /^.*\/boot-handoff$/, replacement: resolve('src/lite/boot-handoff-ground.ts') },
    // The package carries the web edition's font files, where 50 MB leaves them room.
    { find: /^.*\/shipped-fonts$/, replacement: resolve('src/lite/shipped-fonts-faces.ts') },
  ],
};

/** The adapters a Lite host's facts select (`LiteHost`), for whichever host states them. */
const LITE_FACT_ALIASES: readonly { when: (host: LiteHost) => boolean; find: RegExp; replacement: string }[] = [
  // The browser's storage persistence, which a package may not call where its container turns it off.
  { when: (host) => !host.storageKeeping, find: /^.*\/storage\/keep$/, replacement: resolve('src/platform/storage/keep-off-lite.ts') },
];

/** Every alias the build of `host`'s package applies: its own, the ones its facts select, then the shared ones. */
export function liteHostAliases(host: LiteHost): { find: RegExp; replacement: string }[] {
  return [
    ...LITE_HOST_ALIASES[host.id],
    ...LITE_FACT_ALIASES.filter((alias) => alias.when(host)).map(({ find, replacement }) => ({ find, replacement })),
    ...liteAliases,
  ];
}

/** What a locale table the package leaves out loads as: a module without its table, from which the i18n
 *  registry registers nothing (`src/i18n/translations.ts`). */
const ABSENT_TABLE = '\0petit-absent-locale';

/** `value` with every name in it (an object of locale keys with an English one, `LocalizedName`) keeping
 *  only the names in `locales`. */
export function keepLocaleNames(value: unknown, locales: readonly Locale[]): unknown {
  if (Array.isArray(value)) return value.map((item) => keepLocaleNames(item, locales));
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value);
  const name = typeof (value as { en?: unknown }).en === 'string' && entries.every(([key]) => isLocale(key));
  return Object.fromEntries(name
    ? entries.filter(([key]) => locales.includes(key as Locale))
    : entries.map(([key, item]) => [key, keepLocaleNames(item, locales)]));
}

/** Leaves the languages `host`'s package does not carry (`LiteHost.locales`) out of its build: each of
 *  their interface and Help tables loads as an empty module, and the names in the app's data files keep
 *  only the carried languages'. */
export function liteLocalePlugin(host: LiteHost): Plugin {
  const absent = LOCALES.filter((locale) => !host.locales.includes(locale));
  const table = new RegExp(`/src/i18n/locales/(?:help/)?(?:${absent.join('|')})\\.ts$`);
  const source = resolve('src') + '/';
  return {
    name: 'petit-lite-locales',
    enforce: 'pre',
    async resolveId(specifier, importer, options) {
      if (!absent.length || !/\/locales\//.test(specifier)) return null;
      const resolved = await this.resolve(specifier, importer, { ...options, skipSelf: true });
      return resolved && table.test(resolved.id) ? ABSENT_TABLE : null;
    },
    load(id) {
      if (id === ABSENT_TABLE) return 'export {};';
      if (!absent.length || !id.startsWith(source) || !/^[^?]*\.json$/.test(id)) return null;
      return JSON.stringify(keepLocaleNames(JSON.parse(readFileSync(id, 'utf8')), host.locales));
    },
  };
}

/** Modules only a Lite build loads: the Lite folders, the `-lite` adapters, and a container's deliveries and picture recovery. */
const LITE_ONLY = /\/src\/(?:ui\/lite\/|lite\/|editor\/export\/delivery\/host-deliveries|platform\/async\/art-recovery\.|.*-lite\.tsx?$)/;

/** An ordinary web build must never inherit container shims or offline adapters. */
export function webEditionBoundary(): Plugin {
  return {
    name: 'petit-web-edition-boundary',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        for (const [id, module] of Object.entries(item.modules)) {
          if (module.renderedLength && LITE_ONLY.test(id)) {
            this.error(`Offline adapter in web build: ${id}`);
          }
        }
      }
    },
  };
}
