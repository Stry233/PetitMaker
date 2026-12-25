/**
 * A map carried in a link to the app's own page: the share code's payload, base64url-encoded into one
 * parameter. The payload is already entropy coded, so the text runs four thirds of the
 * payload's bytes: about 55 characters for an empty planet, 2,900 to 4,100 for a generated one and
 * up to 3,600 for the dense hand-built ones measured.
 *
 * A container that shares a page's path carries the parameter in the query (`mapLinkFor`). A link a
 * player copies to the app's own site carries it in the fragment (`mapSiteLinkFor`), which a browser
 * keeps to itself: the map reaches no server, and no server's limit on a request line bounds it.
 */
import { base64ToBytes, bytesToBase64 } from '../../core/base/bytes';
import type { MapProvenanceSummary } from '../../core/provenance/types';
import type { ExportableState } from '../save/exportable-state';
import { encodeMapPayload, type ShareCodeMeta } from './codec/payload';
import { fitNotesLast } from './notes-last';

/** The query parameter that carries the map. */
const MAP_LINK_PARAM = 'map';

/** The longest page path, query included, a map travels in: RFC 9110's recommended minimum for a
 *  request line, which every measured real map stays under. */
const MAX_MAP_LINK_PATH = 8000;

/** The longest address a map travels in by its fragment: the longest that Chromium, Firefox and WebKit
 *  were measured to open whole, from an address given to them and from a link followed, and the
 *  longest the clipboards of the hosts that copy such a link were measured to carry whole. */
export const MAX_MAP_SITE_LINK = 64_000;

/** The payload `code` spells, or null for text that is not base64url or runs past any link. */
export function decodeMapLinkCode(code: string): Uint8Array | null {
  if (!code || code.length > MAX_MAP_SITE_LINK || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  try {
    return base64ToBytes(code);
  } catch {
    return null;
  }
}

/** The path of `page` carrying `payload`, or null where it would run past `MAX_MAP_LINK_PATH`. */
function mapLinkPath(page: string, payload: Uint8Array): string | null {
  const path = `${page}?${MAP_LINK_PARAM}=${bytesToBase64(payload, { url: true })}`;
  return path.length <= MAX_MAP_LINK_PATH ? path : null;
}

/** The path of `page` carrying `state`, its title and description left out where only they keep it
 *  from fitting, as a share code leaves them out; null where the map is too large for a link. */
export async function mapLinkFor(page: string, state: ExportableState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta): Promise<string | null> {
  return (await fitNotesLast(state, async (of) => mapLinkPath(page, await encodeMapPayload(of, summary, meta)))).fitted;
}

/** The address of `site`'s first page carrying `payload` in its fragment, or null where the address
 *  would run past `MAX_MAP_SITE_LINK`. */
function mapSiteLink(site: string, payload: Uint8Array): string | null {
  const link = `${site}/#${MAP_LINK_PARAM}=${bytesToBase64(payload, { url: true })}`;
  return link.length <= MAX_MAP_SITE_LINK ? link : null;
}

/** The address on `site`, an origin, that opens `state` there, carried in the fragment, null where the
 *  map is too large for a link; its design notes and then its title and description are left out where
 *  only they keep it from fitting, and `designNotesOmitted` says of a link made that the notes are not in it. */
export async function mapSiteLinkOf(
  site: string, state: ExportableState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta,
): Promise<{ link: string | null; designNotesOmitted: boolean }> {
  const { fitted, designNotesOmitted } = await fitNotesLast(state, async (of) => mapSiteLink(site, await encodeMapPayload(of, summary, meta)));
  return { link: fitted, designNotesOmitted: fitted !== null && designNotesOmitted };
}

/** The address alone (`mapSiteLinkOf`). */
export async function mapSiteLinkFor(site: string, state: ExportableState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta): Promise<string | null> {
  return (await mapSiteLinkOf(site, state, summary, meta)).link;
}

/** The map code a page's address carries, in its query string or else its fragment, or null. */
export function mapLinkCode(search: string, hash = ''): string | null {
  return new URLSearchParams(search).get(MAP_LINK_PARAM) ?? new URLSearchParams(hash.replace(/^#/, '')).get(MAP_LINK_PARAM);
}

/** `text`, a query string or a fragment with its leading `lead`, without the map parameter; `lead`
 *  included where anything is left. */
function withoutParam(text: string, lead: '?' | '#'): string {
  const params = new URLSearchParams(text.startsWith(lead) ? text.slice(1) : text);
  if (!params.has(MAP_LINK_PARAM)) return text;
  params.delete(MAP_LINK_PARAM);
  const rest = params.toString();
  return rest ? `${lead}${rest}` : '';
}

/** `search` and `hash` without the map parameter, each with its `?` or `#` where anything is left. */
export function withoutMapLink(search: string, hash = ''): string {
  return `${withoutParam(search, '?')}${withoutParam(hash, '#')}`;
}
