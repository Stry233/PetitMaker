/**
 * Attribute arrays given back once WebGL holds them. three keeps every attribute's array after
 * uploading it, and only a shader reads some of them. A released array is still asked for again:
 * every scene draws the cached models through its own renderer, which uploads for itself, and a
 * renderer whose lost context came back uploads everything anew. So a released array is never
 * missing to a reader: it is kept as its runs of equal items, the next read lays them out again
 * byte for byte, and the upload that follows releases it once more.
 */
import * as THREE from 'three';

/** An array as runs of equal items: how many items each run holds, each run's item as its bytes,
 *  and an item's width in bytes. */
interface Runs { lengths: Uint32Array; items: Uint8Array; width: number }

/** The share of an array's bytes its runs may take for the array to be released. A model's colours,
 *  ranks and fade groups are constant over a part and take far less; an array that varies from
 *  vertex to vertex stays as it is. */
const PACKED_SHARE = 0.25;

/** The kinds of array that are released: a model's colours and fade groups are floats, its ranks bytes. */
const KINDS = [Float32Array, Uint8Array];

/** `array`'s runs, or null when they take more than `PACKED_SHARE` of it. Items are equal by their
 *  bytes, so what is laid out again is the array bit for bit. */
function runsOf(array: THREE.TypedArray, itemSize: number): Runs | null {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  const width = itemSize * array.BYTES_PER_ELEMENT;
  const most = Math.floor(PACKED_SHARE * bytes.length / (width + Uint32Array.BYTES_PER_ELEMENT));
  const starts: number[] = [];
  for (let at = 0; at < bytes.length; at += width) {
    let same = at > 0;
    for (let b = 0; same && b < width; b++) same = bytes[at + b] === bytes[at - width + b];
    if (same) continue;
    if (starts.length === most) return null;
    starts.push(at);
  }
  const lengths = new Uint32Array(starts.length), items = new Uint8Array(starts.length * width);
  starts.forEach((at, run) => {
    lengths[run] = ((starts[run + 1] ?? bytes.length) - at) / width;
    items.set(bytes.subarray(at, at + width), run * width);
  });
  return { lengths, items, width };
}

/** Lays `runs` out into `array`, which is new and as long as the array they were read from. */
function laidOut(runs: Runs, array: THREE.TypedArray): THREE.TypedArray {
  const bytes = new Uint8Array(array.buffer);
  const { width } = runs;
  let at = 0;
  runs.lengths.forEach((length, run) => {
    const end = at + length * width;
    bytes.set(runs.items.subarray(run * width, (run + 1) * width), at);
    // Each copy doubles what the run has laid, so a long run takes few copies.
    for (let laid = at + width; laid < end;) {
      const step = Math.min(laid - at, end - laid);
      bytes.copyWithin(laid, at, at + step);
      laid += step;
    }
    at = end;
  });
  return array;
}

/**
 * Releases `attribute`'s array after each upload, when it is of a kind in `KINDS` and its runs are
 * few enough to be worth it (`PACKED_SHARE`); whoever reads `attribute.array` afterwards gets it
 * laid out again as it stands now. What is written into the array later reaches the upload that
 * follows and is lost with the release, so this is for an attribute nothing edits once it is built.
 */
export function releaseOnUpload(attribute: THREE.BufferAttribute): void {
  const Kind = KINDS.find((kind) => attribute.array instanceof kind);
  const runs = Kind ? runsOf(attribute.array, attribute.itemSize) : null;
  if (!Kind || !runs) return;
  const { length } = attribute.array;
  // No closure below may hold the array itself, or releasing it would free nothing.
  let held: THREE.TypedArray | null = attribute.array;
  Object.defineProperty(attribute, 'array', {
    configurable: true,
    enumerable: true,
    get: (): THREE.TypedArray => (held ??= laidOut(runs, new Kind(length))),
    set: (array: THREE.TypedArray) => { held = array; },
  });
  attribute.onUpload(() => { held = null; });
}
