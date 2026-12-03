// The one path that reads a provider-returned image URL. Providers serve output from CDN hosts
// unrelated to their API origin, so the host is free; scheme, image signature, and body size are not.
import { scrub } from './errors';
import { isAbortError } from '../../../platform/async/abort';
import { bytesToDataUrl } from '../../../platform/remote/data-url';
import { MAX_IMAGE_BYTES, sniffImageType } from './image-response';
import { StylizeError } from './types';
import { concatBytes } from '../../../core/base/bytes';

function isHttps(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch { return false; }
}

/** `res`'s body, read as it streams and refused as `bad_response` once it passes `maxBytes`. */
export async function readBounded(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > maxBytes) throw new StylizeError('bad_response');
    return bytes;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new StylizeError('bad_response');
      }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return concatBytes(chunks, size);
}

/** The `data` array an OpenAI-style image endpoint answers with. */
export interface ImageDataReply { data?: Array<{ b64_json?: string; url?: string }> }

/** The first image an OpenAI-style reply carries, as a data URL. A `url` is short-lived, so it is
 *  fetched now and re-encoded rather than kept as a remote reference (the caller holds the result
 *  for the whole session). Throws `StylizeError`. */
export async function firstReplyImage(json: unknown, signal?: AbortSignal): Promise<string> {
  const item = (json as ImageDataReply).data?.[0];
  if (!item) throw new StylizeError('bad_response');
  if (item.b64_json) return `data:image/png;base64,${item.b64_json}`;
  if (item.url) return fetchProviderImage(item.url, signal);
  throw new StylizeError('bad_response');
}

/** Fetch a provider image URL and re-encode it as a data URL. Throws `StylizeError`. */
export async function fetchProviderImage(url: string, signal?: AbortSignal): Promise<string> {
  if (!isHttps(url)) throw new StylizeError('bad_response');

  let res: Response;
  try {
    res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new StylizeError('network', scrub(String(err instanceof Error ? err.message : err)));
  }
  if (!res.ok) throw new StylizeError('bad_response');

  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw new StylizeError('bad_response');
  }

  const bytes = await readBounded(res, MAX_IMAGE_BYTES);
  const mime = sniffImageType(bytes);
  if (!mime) throw new StylizeError('bad_response');

  return bytesToDataUrl(bytes, mime);
}
