/** The runtime's binary as the worker fetched it: a web build ships it gzip-compressed, development
 *  serves it as it is, and a host may already have decoded it on the way, so the gzip magic decides. */
const GZIP_MAGIC = [0x1f, 0x8b] as const;

/** `bytes` inflated where they are a gzip stream, else as they came. */
export async function runtimeBinary(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== GZIP_MAGIC[0] || bytes[1] !== GZIP_MAGIC[1]) return bytes;
  const inflated = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(inflated).arrayBuffer());
}
