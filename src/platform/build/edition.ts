/**
 * The edition profile: what this build can do.
 *
 * Interface code asks a capability here (its copy variants are `i18n/terms/edition-copy.ts`), and a record that only some
 * editions offer carries `lite` or `needs` (see `EditionVariant`), so no surface tests the edition,
 * the Lite host or the web host by id. `IS_LITE` itself is read by the version identity, the brand name and the
 * 3D scene's frame budget; the renderers' quality tuning reads `USES_LIGHT_PICTURE`.
 */
import { LOCALES, type Locale } from '../../core/model/locale.ts';
import { activeLiteHost } from './lite-hosts';
import { activeWebHost } from './web-hosts';
import { placeTraits } from '../host/web-host-place';

/** The offline edition is selected at build time. Defined here, beside the constants derived from
 *  it, so the build folds them and drops what the edition cannot use. */
export const IS_LITE = typeof __PETIT_LITE__ !== 'undefined' && __PETIT_LITE__;
/** The container a Lite build is packaged for (`lite-hosts.ts`); null in the web edition. */
const LITE_HOST = IS_LITE ? activeLiteHost() : null;
/** The platform a web build is packaged for (`web-hosts.ts`); null on the site and in Lite. */
const WEB_HOST = IS_LITE ? null : activeWebHost();

/** The id of the platform this build is packaged for, which a document's words for that platform alone are
 *  marked with (`legal/edition-wording.ts`); null on the site and in Lite. Interface code asks a capability. */
export const WEB_HOST_ID: string | null = WEB_HOST ? WEB_HOST.id : null;

// Named constants keep unavailable imports removable from the offline bundle.
export const SUPPORTS_ASSISTANT = !IS_LITE;
export const SUPPORTS_JSON_FILES = !IS_LITE;
export const SUPPORTS_CLIPBOARD = !IS_LITE;
export const SUPPORTS_EXTERNAL_LINKS = !IS_LITE;
export const SUPPORTS_WORKERS = !IS_LITE;
/** Reading a file's bytes with `fetch`; a Lite container allows the page no request of its own. */
export const SUPPORTS_FETCH = !IS_LITE;
export const SUPPORTS_FULLSCREEN = !IS_LITE;
/** Taking the pointer so the mouse looks round without a button held (`input/pointer-lock.ts`); a
 *  host's container is driven by touch and grants no pointer lock. */
export const SUPPORTS_POINTER_LOCK = !IS_LITE;
/** Whether the page is served from its deployment's own site; a web host's package is served from the
 *  host's origin. */
export const ON_OWN_SITE = !WEB_HOST;
/** Installing the page as an app; a package runs inside its host's container, which is the app. */
export const SUPPORTS_APP_INSTALL = !IS_LITE && ON_OWN_SITE;
/** Signing in with an assistant provider in place of pasting a key: the provider returns to the site's
 *  own address, and the mainland exchange is the site's own function. */
export const SUPPORTS_SIGN_IN = SUPPORTS_ASSISTANT && ON_OWN_SITE;
/** An agent host on the user's machine working the open map through the local program: the program answers only the
 *  site's own origins, which a host's package is not served from. */
export const SUPPORTS_OUTSIDE_AGENT = SUPPORTS_ASSISTANT && ON_OWN_SITE;
/** Advising a visitor in an app's built-in view or an older engine to open the site in another browser;
 *  a host's container is the browser its package is built for. */
export const ADVISES_OTHER_BROWSER = ON_OWN_SITE;
/** Whether the page's origin is shared with pages that are not the app's, as a host that serves every
 *  package from one origin makes it. Nothing secret is written to a browser store there: a provider key
 *  lives in memory for the visit. */
export const SHARES_ORIGIN = !!WEB_HOST && WEB_HOST.sharedOrigin;
export const SUPPORTS_DOWNLOADS = !IS_LITE;
/** About's sponsorship links: outside links, and left out where a host's rules for a tool forbid an
 *  entry to a payment outside it. */
export const SHOWS_SUPPORT_LINKS = SUPPORTS_EXTERNAL_LINKS && (!WEB_HOST || WEB_HOST.supportLinks);
/** Keeping several maps in the browser as separate records, one a tab; the offline edition keeps the
 *  one saved map, since its containers' engines go back to ones without Web Locks. */
export const KEEPS_SEVERAL_MAPS = !IS_LITE;
/** The welcome tips' reels: the offline package cannot hold them, and its container has no fetch. */
export const SUPPORTS_TOUR_REELS = !IS_LITE;
/** Reading a planet from a recorded game video: a worker and a full-size video decode. */
export const SUPPORTS_VIDEO_IMPORT = SUPPORTS_WORKERS;
/** The licence texts travel inside the bundle where the edition cannot link out to them. */
export const BUNDLES_LICENSE_TEXTS = !SUPPORTS_EXTERNAL_LINKS;
/** Whether the page asks the browser to keep its storage when space runs low (`storage/keep.ts`); a
 *  Lite host's container may turn that request off. */
export const ASKS_TO_KEEP_STORAGE = LITE_HOST ? LITE_HOST.storageKeeping : true;
/** Reading a map from its exported picture, which the visitor picks from the device. */
export const SUPPORTS_PICTURE_IMPORT = LITE_HOST ? LITE_HOST.pictureImport : true;
/** Letter generation, which lays words the visitor may type. */
export const SUPPORTS_LETTER_GENERATION = LITE_HOST ? LITE_HOST.letterGeneration : true;
/** Whether a player types the author a blueprint names, rather than taking the name the platform gives. */
export const SUPPORTS_TYPED_AUTHOR = LITE_HOST ? LITE_HOST.typedAuthor : true;
/** Saving the share window's picture as a browser download. */
export const SUPPORTS_PICTURE_DOWNLOAD = LITE_HOST ? LITE_HOST.pictureDownload : SUPPORTS_DOWNLOADS;
/** Picture generation from the package's own character portraits. */
export const SUPPORTS_PICTURE_GENERATION = LITE_HOST ? LITE_HOST.pictureGeneration : true;
/** Whether the renderers keep the light device profile: the map starts at one device pixel a point or
 *  fewer and without shadows, antialiasing or full models, and earns sharpness by measured headroom.
 *  Elsewhere they follow the device's graphics as the web edition does (`device/device-quality.ts`). */
export const USES_LIGHT_PICTURE = LITE_HOST ? !LITE_HOST.webPicture : false;
/** The interface and Help languages this build offers, in the picker's order: the ones its Lite host's
 *  package carries (`LiteHost.locales`), every one in the web edition. */
export const EDITION_LOCALES: readonly Locale[] = LITE_HOST ? LOCALES.filter((locale) => LITE_HOST.locales.includes(locale)) : LOCALES;
/** Whether `value` is a language this build offers. */
export function offersLocale(value: unknown): value is Locale {
  return (EDITION_LOCALES as readonly unknown[]).includes(value);
}
/** CSS `min()` in inline sizes; the offline container's WebView may predate it. */
export const SUPPORTS_CSS_MIN = !IS_LITE;
/** The export window's segmented options wrap their labels, which run longer in the offline copy. */
export const WRAPS_EXPORT_OPTION_LABELS = IS_LITE;

/** What a record may need from the build: it is offered only where the capability holds. */
const NEEDS = {
  appInstall: SUPPORTS_APP_INSTALL,
  signIn: SUPPORTS_SIGN_IN,
  outsideAgent: SUPPORTS_OUTSIDE_AGENT,
  pictureImport: SUPPORTS_PICTURE_IMPORT,
  letterGeneration: SUPPORTS_LETTER_GENERATION,
  pictureGeneration: SUPPORTS_PICTURE_GENERATION,
  mapLibrary: KEEPS_SEVERAL_MAPS,
  /** A provider key is kept in the browser from one visit to the next. */
  keptKeys: !SHARES_ORIGIN,
  /** A file or a picture may reach the player another way than by a download: the package is also
   *  shown by clients of its host (`web-hosts.ts:WebHost.places`), or the page stands where a
   *  download's arrival is unknown, which only the page itself tells (`host/web-host-place.ts`). */
  get linkDelivery(): boolean {
    return (!!WEB_HOST && WEB_HOST.places.length > 0) || (SUPPORTS_DOWNLOADS && placeTraits().downloads === 'untold');
  },
  /** "A browser" names somewhere else than where the page stands: not so where the place is a browser
   *  of the player's own (`PlaceTraits.ownBrowser`), which only the page itself tells. */
  get browserElsewhere(): boolean {
    return !placeTraits().ownBrowser;
  },
} as const;
export type EditionNeed = keyof typeof NEEDS;

/** A record's edition fields: `lite: false` leaves it out of the offline edition and an object
 *  replaces those fields there; `needs` leaves it out of every build that lacks that capability,
 *  and `lacking` replaces fields in every build that lacks the capability it is keyed by, which is
 *  how a record differs between hosts without naming one. */
export interface EditionVariant<T> {
  lite?: false | Partial<T>;
  needs?: EditionNeed;
  lacking?: Partial<Record<EditionNeed, Partial<T>>>;
}

/** Whether this build offers `record`. */
export function inEdition(record: { lite?: unknown; needs?: EditionNeed }): boolean {
  return (!IS_LITE || record.lite !== false) && (!record.needs || NEEDS[record.needs]);
}

/** `records` as this build offers them, in order: the ones it leaves out dropped, its replacements
 *  applied and the edition fields removed. */
export function forEdition<T extends object>(records: readonly (T & EditionVariant<T>)[]): T[] {
  return records.filter(inEdition).map(({ lite, needs: _needs, lacking, ...record }) => {
    const missing = Object.entries(lacking ?? {}).filter(([need]) => !NEEDS[need as EditionNeed]);
    return Object.assign({}, record, IS_LITE && lite ? lite : {}, ...missing.map(([, fields]) => fields)) as T;
  });
}
