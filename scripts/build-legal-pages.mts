// Generates static documents, robots, sitemap, and security.txt after Vite.
// PETIT_RELEASE=1 enables release validation; path-based previews keep only their noindex app.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { LEGAL } from '../src/legal/config';
import { DEPLOY_TARGETS, targetById } from '../src/platform/build/deploy-targets';
import { pagePlan, writeAll, resolveMode } from './legal-pages-core.mts';
import { redirectsFile } from './redirects-core.mts';
import { webManifest } from './site-html.mts';

async function main(): Promise<void> {
  if (process.env.PETIT_BASE_PATH && process.env.PETIT_BASE_PATH !== '/') return;
  const mode = resolveMode(process.env);
  const distDir = join(process.cwd(), 'dist');

  if (!existsSync(distDir)) {
    console.warn(`[build-legal-pages] ${distDir} does not exist yet — run "vite build" first.`);
  }
  mkdirSync(distDir, { recursive: true });

  // Production homepages must remain indexable even when verified from a local source checkout.
  const indexPath = join(distDir, 'index.html');
  if (mode === 'release' && existsSync(indexPath) && /name="robots"[^>]*noindex/.test(readFileSync(indexPath, 'utf8'))) {
    throw new Error(
      'dist/index.html carries noindex in a release build. Build production at the domain root.'
    );
  }

  writeAll(distDir, LEGAL, mode);

  // The static manifest in `public/` is the global one; each deployment installs under its own name.
  writeFileSync(join(distDir, 'manifest.webmanifest'), webManifest(targetById(process.env.PETIT_TARGET)), 'utf8');

  // Cloudflare reads `_redirects`; the Chinese edge serves slashed page paths and receives none.
  if (LEGAL.canonicalOrigin === DEPLOY_TARGETS.global.canonicalOrigin) {
    writeFileSync(join(distDir, '_redirects'), redirectsFile(pagePlan(LEGAL)), 'utf8');
  }

  console.log(`[build-legal-pages] wrote static legal pages + sitemap/robots/security.txt into ${distDir} (mode: ${mode}).`);

  // The last writer of the output, so the count is what the host receives.
  const target = targetById(process.env.PETIT_TARGET);
  const files = readdirSync(distDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;
  if (files > target.fileCountLimit) {
    throw new Error(`${files} files in ${distDir}, over the ${target.fileCountLimit} the ${target.id} host takes in one deployment.`);
  }
  console.log(`[build-legal-pages] ${files} files, within the ${target.id} host's ${target.fileCountLimit}.`);
}

main().catch((err) => {
  console.error('[build-legal-pages] failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
