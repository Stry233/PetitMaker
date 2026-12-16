/**
 * Runs the app's modules from the source tree under plain Node, for the scripts that need the
 * editor's own code and no build of it: the from-source MCP program (`server.mts`) and the
 * package's build, which reads the tools a page offers (`build-package.mts`). Vite only
 * transforms modules here, as the test runner does: no port is listened on, no file is watched, no
 * dependency is pre-bundled, and neither a configuration file nor an environment file is read (the
 * site's own configuration serves a sign-in endpoint from environment files).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface Source {
  /** The app's version as the site's own configuration computes it, so a file saved here names the version that wrote it. */
  version: string;
  info: { buildNumber: string; sha: string };
  /** Loads a module of the tree by its path from the root. */
  load(path: string): Promise<unknown>;
  close(): Promise<void>;
}

/** The tree at `root`, ready to load modules from; null where the clone's packages are not installed. */
export async function openSource(root: string): Promise<Source | null> {
  const packages = await Promise.all([import('vite'), import('vite-node/server'), import('vite-node/client')]).catch(() => null);
  if (!packages) return null;
  const [{ createServer }, { ViteNodeServer }, { ViteNodeRunner }] = packages;
  const { catalogInlinePlugin } = await import('../catalog-inline-plugin.mts');
  const { gzipAssetPlugin } = await import('../gzip-asset-plugin.mts');
  const { STAMP_PATH, resolveBuildInfo, resolveVersion } = await import('../build-info-core.mts');

  const read = (path: string): string | null => { try { return readFileSync(join(root, path), 'utf8'); } catch { return null; } };
  const { info } = resolveBuildInfo({ readStamp: () => read(STAMP_PATH) });
  const pkgVersion = (JSON.parse(read('package.json') ?? '{}') as { version?: string }).version ?? '0.0.0';
  const version = resolveVersion({ pkgVersion, buildNumber: info.buildNumber, release: info.release, lastRelease: info.lastRelease });

  const vite = await createServer({
    root,
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [catalogInlinePlugin(), gzipAssetPlugin()],
    define: { __APP_VERSION__: JSON.stringify(version), __BUILD_NUMBER__: JSON.stringify(info.buildNumber), __BUILD_SHA__: JSON.stringify(info.sha) },
    // A checkout may link another's installed packages, which Vite reads only where their real folder is allowed.
    server: { middlewareMode: true, hmr: false, ws: false, watch: null, fs: { allow: [root, dirname(realpathSync(join(root, 'node_modules')))] } },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await vite.environments.client.pluginContainer.buildStart({});
  const node = new ViteNodeServer(vite);
  const runner = new ViteNodeRunner({
    root: vite.config.root,
    base: vite.config.base,
    fetchModule: (id) => node.fetchModule(id),
    resolveId: (id, importer) => node.resolveId(id, importer),
  });
  await runner.executeId('/@vite/env');
  return { version, info, load: (path) => runner.executeFile(resolve(root, path)), close: () => vite.close() };
}
