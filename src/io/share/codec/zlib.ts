// Zlib/DEFLATE compression and decompression via the browser's Compression Streams API.
import { ImportError } from '../../save/admission/import-error';
import { concatBytes } from '../../../core/base/bytes';

/** Append-only. The manifest records the exact method so the algorithm is swappable. */
export enum CompressionMethod { Store = 0, DeflateRaw = 1, Deflate = 2, Gzip = 3 }

/** The Compression Streams format name of a compressed method. */
export type StreamFormat = 'deflate' | 'deflate-raw' | 'gzip';

function streamFormat(m: CompressionMethod): StreamFormat {
  switch (m) {
    case CompressionMethod.Deflate: return 'deflate';
    case CompressionMethod.DeflateRaw: return 'deflate-raw';
    case CompressionMethod.Gzip: return 'gzip';
    default: throw new ImportError('decode-failed', `Unknown compression method ${m}.`);
  }
}

export async function deflate(bytes: Uint8Array, method: CompressionMethod): Promise<Uint8Array> {
  if (method === CompressionMethod.Store) return bytes.slice();
  const format = streamFormat(method);
  let cs: CompressionStream;
  try { cs = new CompressionStream(format); }
  catch { return (await import('./compression-fallback')).compress(bytes, format); }
  const w = cs.writable.getWriter();
  // Capture the write+close chain so a later cancel can't surface as an unhandled rejection.
  const pump = w.write(bytes as Uint8Array<ArrayBuffer>).then(() => w.close()).catch(() => {});
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; if (value) { chunks.push(value); total += value.length; } }
  await pump;
  return concatBytes(chunks, total);
}

/** Decompresses untrusted bytes; a stream the decompressor rejects is `ImportError('corrupt')`. */
export async function inflate(
  bytes: Uint8Array,
  method: CompressionMethod,
  opts: { maxBytes: number; maxRatio: number },
): Promise<Uint8Array> {
  try {
    return await inflateBounded(bytes, method, opts);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('corrupt', 'Malformed compressed data.');
  }
}

/** The compressed bytes `inflateEach` hands the decompressor at a time; a picture's rows inflate to a few megabytes a slice. */
const INFLATE_SLICE = 16 * 1024;

/** Decompresses untrusted bytes a piece at a time into `sink`, the whole output never in memory. A
 *  stream past `maxBytes`, or one the decompressor rejects, is `ImportError('corrupt')`; a browser
 *  without the Compression Streams API is `ImportError('decode-failed')`, since its fallback
 *  decompresses in one piece. `sink` keeps no piece: each is emptied once it returns. */
export async function inflateEach(
  bytes: Uint8Array,
  method: Exclude<CompressionMethod, CompressionMethod.Store>,
  maxBytes: number,
  sink: (piece: Uint8Array) => void,
): Promise<void> {
  let ds: DecompressionStream;
  try { ds = new DecompressionStream(streamFormat(method)); }
  catch { throw new ImportError('decode-failed', 'No streaming decompressor.'); }
  const w = ds.writable.getWriter();
  // The input goes in slices, each once the reader has taken what the last one gave: a stream handed
  // its whole input at once queues its whole output, which is what this function exists not to hold.
  const pump = (async () => {
    for (let at = 0; at < bytes.length; at += INFLATE_SLICE) {
      await w.ready;
      await w.write(bytes.subarray(at, at + INFLATE_SLICE) as Uint8Array<ArrayBuffer>);
    }
    await w.close();
  })().catch(() => {});
  const reader = ds.readable.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > maxBytes) throw new ImportError('corrupt', 'Decompressed data exceeds safety limit.');
      sink(value);
      // A piece taken is given back at once where the engine can (ES2024): the stream makes a new
      // buffer for each, and hundreds of megabytes of them would otherwise wait for a collection.
      (value.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0);
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    if (e instanceof ImportError) throw e;
    throw new ImportError('corrupt', 'Malformed compressed data.');
  } finally {
    await pump;
  }
}

async function inflateBounded(
  bytes: Uint8Array,
  method: CompressionMethod,
  opts: { maxBytes: number; maxRatio: number },
): Promise<Uint8Array> {
  if (method === CompressionMethod.Store) {
    if (bytes.length > opts.maxBytes) throw new ImportError('corrupt', 'Payload exceeds size limit.');
    return bytes.slice();
  }
  // Abort once output would exceed the smaller of the absolute cap and the ratio guard.
  const ratioCap = Math.max(64, bytes.length * opts.maxRatio);
  const cap = Math.min(opts.maxBytes, ratioCap);
  const format = streamFormat(method);
  let ds: DecompressionStream;
  try { ds = new DecompressionStream(format); }
  catch { return (await import('./compression-fallback')).decompress(bytes, format, cap); }
  const w = ds.writable.getWriter();
  const pump = w.write(bytes as Uint8Array<ArrayBuffer>).then(() => w.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > cap) {
        await reader.cancel().catch(() => {});
        await pump;
        throw new ImportError('corrupt', 'Decompressed data exceeds safety limit.');
      }
      chunks.push(value);
    }
  }
  await pump;
  return concatBytes(chunks, total);
}
