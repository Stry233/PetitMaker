/**
 * Unpacks a JSON value a Lite build packed (`scripts/lite-build-plugin.mts:packJson`): base64 of one zstd
 * frame of the value's UTF-8 JSON text. The frame is one segment that records its content size, so fzstd
 * allocates the text's size once, never a long-range window; it is plain script, as Lite allows no
 * WebAssembly, and needs nothing past ES2017.
 */
import { decompress } from 'fzstd';

export function unpackJson(packed: string): unknown {
  const binary = atob(packed);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(decompress(bytes))) as unknown;
}
