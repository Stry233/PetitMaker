/**
 * The web edition built for a platform that serves it from a package (`src/platform/build/web-hosts.ts`):
 * the site's build with base `./`, lowered to the host's engine, without the files only the site's own
 * origin can use, and with the engine's missing built-ins supplied ahead of the app and of each worker.
 */
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { targetById, type DeployTarget } from '../src/platform/build/deploy-targets.ts';
import type { WebHost, WebHostId } from '../src/platform/build/web-hosts.ts';

/** Where a host's build lands, beside the site's `dist/`. */
export const webHostBuildFolder = (host: WebHostId): string => `dist-${host}`;

/** The deployment a build is for: the host's own where one is named, and a conflicting `PETIT_TARGET` fails. */
export function webHostTarget(host: WebHost | null, fromEnv: DeployTarget): DeployTarget {
  if (!host) return fromEnv;
  if (process.env.PETIT_TARGET && process.env.PETIT_TARGET !== host.deployment) {
    throw new Error(`PETIT_WEB_HOST=${host.id} builds the ${host.deployment} deployment, not PETIT_TARGET=${process.env.PETIT_TARGET}`);
  }
  return targetById(host.deployment);
}

/** Files of `public/` that work only on the site's own origin (`edition.ts:ON_OWN_SITE`): its host's
 *  header rules, the sign-in return page, and the install offer and its manifest. */
const OWN_SITE_FILES = ['_headers', 'connect', 'connect-return.js', 'install-offer.js', 'manifest.webmanifest'];

/** The built-ins the host's engine lacks, loaded first by the page entry and by every worker. */
const ENGINE_POLYFILLS = resolve('src/platform/build/engine-polyfills.ts');
const ENTRY = /\/src\/main\.tsx$|\.worker\.ts$/;

/** Prepends the engine polyfills to the page entry and every worker entry. */
export function enginePolyfills(): Plugin {
  return {
    name: 'petit:engine-polyfills',
    enforce: 'pre',
    transform(code, id) {
      if (!ENTRY.test(id.split('?')[0]!.replace(/\\/g, '/'))) return null;
      return { code: `import ${JSON.stringify(ENGINE_POLYFILLS)};\n${code}`, map: null };
    },
  };
}

/** The entry page and output folder a host's package takes: none of `OWN_SITE_FILES`, the entry page
 *  naming neither the manifest nor the install offer. */
export function webHostBuildPlugin(): Plugin[] {
  let outDir = '';
  return [enginePolyfills(), {
    name: 'petit:web-host-page',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html: string) => html
        .replace(/\s*<link rel="manifest"[^>]*>/, '')
        .replace(/\s*<!--[^>]*install offer[^>]*-->\s*<script src="[^"]*install-offer\.js"><\/script>/, ''),
    },
    closeBundle() {
      for (const file of OWN_SITE_FILES) rmSync(join(outDir, file), { recursive: true, force: true });
    },
  }];
}
