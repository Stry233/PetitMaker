/**
 * The platforms that serve the full web edition from a package of their own.
 *
 * A host's build is the web edition of its deployment (`deploy-targets.ts`) with base `./`, lowered to
 * the host's engine and served from the host's origin, never the deployment's own site; `edition.ts`
 * turns that into capabilities, and interface code asks those and never reads a host.
 */
import type { DeployTargetId } from './deploy-targets';

export type WebHostId = 'taptap';

export interface WebHost {
  id: WebHostId;
  /** The deployment whose language, assistant providers, model catalog and canonical site the package
   *  takes. */
  deployment: DeployTargetId;
  /** The oldest engine the host documents, as an esbuild-style target the build lowers JS and CSS to. */
  engine: string;
}

// TapTap's game tool box serves an uploaded ZIP in its own client and website and names Chrome 89 as the
// preview browser; its package rules are `scripts/taptap-package-core.mts`'s.
const TAPTAP: WebHost = { id: 'taptap', deployment: 'cn', engine: 'chrome89' };

const WEB_HOSTS: Readonly<Record<WebHostId, WebHost>> = { taptap: TAPTAP };

/** The host named `id`, null where none is named. An unknown name throws, so a misspelt host never
 *  builds the site. */
function webHostById(id: string | undefined | null): WebHost | null {
  if (!id) return null;
  if (!(Object.keys(WEB_HOSTS) as string[]).includes(id)) throw new Error(`Unknown web host "${id}"; expected one of ${Object.keys(WEB_HOSTS).join(', ')}`);
  return WEB_HOSTS[id as WebHostId];
}

/** Node-based tools read the environment where no build define ran. */
declare const process: { env?: Record<string, string | undefined> } | undefined;

/** The host this web build is packaged for, null for the site: Vite's define in the bundle, empty for
 *  the site, `PETIT_WEB_HOST` in Node. Read at call time, so a test may stub the global. Each host is
 *  compared by its literal id, so a bundle's define folds this to its own entry. */
export function activeWebHost(): WebHost | null {
  if (typeof __PETIT_WEB_HOST__ === 'string') {
    return __PETIT_WEB_HOST__ === '' ? null : __PETIT_WEB_HOST__ === 'taptap' ? TAPTAP : webHostById(__PETIT_WEB_HOST__);
  }
  return webHostById(typeof process !== 'undefined' ? process.env?.PETIT_WEB_HOST : undefined);
}
