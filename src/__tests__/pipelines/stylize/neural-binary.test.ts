import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { runtimeBinary } from '../../../pipelines/stylize/neural/binary';

// A WebAssembly module's header: the magic `\0asm` and version 1.
const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...Array.from({ length: 4096 }, (_, i) => i % 7)]);

describe('the on-device illustration runtime binary', () => {
  it('opens from the gzip copy a web build ships', async () => {
    expect(await runtimeBinary(new Uint8Array(gzipSync(WASM)))).toEqual(WASM);
  });

  it('opens as it came where development or the host already sent it decoded', async () => {
    expect(await runtimeBinary(WASM)).toBe(WASM);
  });
});
