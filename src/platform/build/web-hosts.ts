/**
 * The platforms that serve the full web edition from a package of their own.
 *
 * A host's build is the web edition of its deployment (`deploy-targets.ts`) with base `./`, lowered to
 * the host's engine and served from the host's origin, never the deployment's own site; `edition.ts`
 * turns that into capabilities, and interface code asks those and never reads a host.
 */
import type { DeployTargetId } from './deploy-targets';

export type WebHostId = 'taptap';

/** What a page can tell of where it runs without asking for anything a client puts on it: its user
 *  agent and whether another page frames it. */
export interface PageMarks {
  userAgent: string;
  framed: boolean;
}

/** What becomes of a download a page starts in a place: it reaches the player as a file, it never does,
 *  or it is unknown: neither documented nor measured to hold for every player there, and the page hears
 *  nothing either way. */
export type DownloadFate = 'arrives' | 'never' | 'untold';

/** What a place lets a hosted page do, each as measured there (`platform/host/web-host-place.ts`). */
export interface PlaceTraits {
  downloads: DownloadFate;
  /** A picture the page copies reaches the clipboard. */
  pictureCopy: boolean;
  /** Text the page copies reaches the clipboard. */
  textCopy: boolean;
  /** The place is a browser of the player's own, so what it does not save another browser may. */
  ownBrowser?: boolean;
}

/** One place a host shows its package in, told by marks measured in the package's own page. */
interface WebHostPlace {
  holds: (page: PageMarks) => boolean;
  traits: PlaceTraits;
}

export interface WebHost {
  id: WebHostId;
  /** The deployment whose language, assistant providers, model catalog and canonical site the package
   *  takes. */
  deployment: DeployTargetId;
  /** The oldest engine the host documents, as an esbuild-style target the build lowers JS and CSS to. */
  engine: string;
  /** The places measured for this host, the first that holds winning. */
  places: readonly WebHostPlace[];
  /** Every other place the package finds itself in, a client that was not measured included: what
   *  becomes of a download there is unknown, and nothing that was not measured to work is offered. */
  elsewhere: PlaceTraits;
  /** Whether the host's rules for a tool let it hold an entry to a payment outside the host, a
   *  sponsorship link included. */
  supportLinks: boolean;
  /** Whether the host serves every package from one origin, each under a path of its own: a page that
   *  is not the app's then reads, replaces and deletes whatever the app keeps in the browser's stores. */
  sharedOrigin: boolean;
}

// TapTap's game tool box serves an uploaded ZIP in its own clients and website and names Chrome 89 as the
// preview browser; its package rules are `scripts/taptap-package-core.mts`'s. Its tool programme says a tool
// holds no third-party payment entry, and its guide for tool uploaders says not to rely on its bridge, so no
// object a client puts on the page is asked for.
const TAPTAP: WebHost = {
  id: 'taptap', deployment: 'cn', engine: 'chrome89',
  places: [
    // The desktop client shows the website's page in a view of its own and names itself in the user agent. In a
    // signed-in run of the macOS client it cancelled every download a page started, as a player's screenshot of
    // its notice shows, and its clipboard took text and pictures. The Windows client was not run: it takes these
    // traits where it sends the same token, and the next place's where it does not.
    { holds: (page) => /\bTapPC\//.test(page.userAgent), traits: { downloads: 'never', pictureCopy: true, textCopy: true } },
    // The website in a browser: the tool stands in a frame of the site's page and the user agent names no client.
    // A visitor's download, text copy and picture copy all arrived there in Chrome's desktop engine, the one
    // browser run. A client that frames the tool and names itself nowhere reads as this place; none was measured.
    { holds: (page) => page.framed, traits: { downloads: 'arrives', pictureCopy: true, textCopy: true } },
  ],
  // The Android app shows the tool as a top-level page, as a direct visit to the tool's address does. In an emulator
  // the app refused every download as a guest, and a player's report, device and version not given, says downloads
  // work; a picture written to the clipboard there was lost or refused, and text was copied.
  elsewhere: { downloads: 'untold', pictureCopy: false, textCopy: true },
  supportLinks: false,
  // Every tool stands under its own path of one origin. A second page under another path of one origin read a
  // sealed key's text and the stored map in every engine measured, since the browser decrypts for any page of the origin.
  sharedOrigin: true,
};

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
