import { localReachStates } from './local-reach';

/** IPv4 private (RFC 1918) and link-local blocks, as [first octet, second octet low, high]. */

const LOCAL_V4: readonly (readonly [number, number, number])[] = [[10, 0, 255], [172, 16, 31], [192, 168, 168], [169, 254, 254]];

/** Whether a URL hostname names the local network before it is resolved: an RFC 1918 or 169.254
 *  literal, an mDNS `.local` name, or an IPv6 unique-local (fc00::/7) or link-local (fe80::/10) literal.
 *  These are the hosts a browser with Local Network Access lets a secure page reach over http. */
function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.endsWith('.local')) return true;
  const v6 = /^\[([0-9a-f:.]+)\]$/.exec(host)?.[1];
  // The URL parser drops leading zeros, so a first group of four digits is the only spelling of either block.
  if (v6 !== undefined) return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(v6);
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  return LOCAL_V4.some(([first, low, high]) => a === first && b >= low && b <= high);
}

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1)$/i;

/** Whether an address is plain http to a host on the local network (never loopback). */
export function isLocalNetworkHttp(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'http:' && isLocalNetworkHost(url.hostname);
  } catch {
    return false;
  }
}

/** Normalize a custom endpoint, requiring HTTPS except for loopback and the local network, and removing URL credentials. */
export function sanitizeEndpointUrl(raw: string): string {
  let u = raw.trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `https://${u}`;
  try {
    const url = new URL(u);
    // The CSP host grammar cannot express an IPv6 literal.
    if (url.hostname === '[::1]') url.hostname = 'localhost';
    if (url.protocol === 'http:' && !LOOPBACK_HOST.test(url.hostname) && !isLocalNetworkHost(url.hostname)) {
      url.protocol = 'https:';
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.username = '';
    url.password = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

const LOOPBACK_HTTP = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/;

export type EndpointProblem = 'http' | 'invalid';

/** Why a typed endpoint cannot be saved, or null where it can: HTTPS anywhere, HTTP on loopback and
 *  the local network. `http` is a plain-HTTP address elsewhere, which an https page is never allowed
 *  to fetch (mixed content). */
export function endpointUrlProblem(raw: string): EndpointProblem | null {
  const typed = raw.trim();
  if (/^https:\/\/\S+/.test(typed) || LOOPBACK_HTTP.test(typed) || isLocalNetworkHttp(typed)) return null;
  return /^http:\/\/[^\s/?#]+/i.test(typed) ? 'http' : 'invalid';
}

/** Gate for a typed endpoint before it is saved. */
export function endpointUrlLooksUsable(raw: string): boolean {
  return endpointUrlProblem(raw) === null;
}

let addressSpaceRead: boolean | undefined;

/** Whether this browser's fetch reads `targetAddressSpace`: a dictionary member the engine does not
 *  know is never read, so the getter runs only where it is supported. */
function readsAddressSpace(): boolean {
  if (addressSpaceRead === undefined) {
    addressSpaceRead = false;
    try {
      new Request('data:,', { get targetAddressSpace() { addressSpaceRead = true; return 'local'; } } as RequestInit);
    } catch {
      // An engine that knows the member but refuses the value still read it.
    }
  }
  return addressSpaceRead;
}

/** The fetch options that declare a request to a local-network http address as such, where the
 *  browser reads them; empty for any other address. */
export function localNetworkInit(url: string | undefined): { targetAddressSpace?: 'local' } {
  return url !== undefined && isLocalNetworkHttp(url) && readsAddressSpace() ? { targetAddressSpace: 'local' } : {};
}

/** Whether the page holds local network access, by the first of the permission's names the browser knows; false
 *  where it is not granted or the browser names no such permission. */
export async function localNetworkGranted(): Promise<boolean> {
  return (await localReachStates('local-network'))[0] === 'granted';
}
