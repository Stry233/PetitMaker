/** Normalize a custom endpoint, requiring HTTPS except for loopback and removing URL credentials. */
export function sanitizeEndpointUrl(raw: string): string {
  let u = raw.trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `https://${u}`;
  try {
    const url = new URL(u);
    // The CSP host grammar cannot express an IPv6 literal.
    if (url.hostname === '[::1]') url.hostname = 'localhost';
    if (url.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/i.test(url.hostname)) {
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

/** Why a typed endpoint cannot be saved, or null where it can: HTTPS anywhere, HTTP only on loopback.
 *  `http` is a plain-HTTP address elsewhere, which an https page is never allowed to fetch (mixed content). */
export function endpointUrlProblem(raw: string): 'http' | 'invalid' | null {
  const typed = raw.trim();
  if (/^https:\/\/\S+/.test(typed) || LOOPBACK_HTTP.test(typed)) return null;
  return /^http:\/\/[^\s/?#]+/i.test(typed) ? 'http' : 'invalid';
}

/** Gate for a typed endpoint before it is saved. */
export function endpointUrlLooksUsable(raw: string): boolean {
  return endpointUrlProblem(raw) === null;
}
