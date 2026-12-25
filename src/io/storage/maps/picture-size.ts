// The size of a picture kept as a data URL, read from its head without decoding the picture.
import { base64ToBytes } from '../../../core/base/bytes';

/** How much of the picture's text is read, in base64 characters: a JPEG's frame stands before its
 *  data, after its tables and whatever segments its encoder wrote first (a colour profile is a few
 *  kilobytes). */
const HEAD_CHARS = 16_384;
const BASE64 = ';base64,';

/** The long side, in px, of the JPEG a data URL holds, as its frame says it; null for any other
 *  text and for a head that holds no frame. */
export function jpegLongSide(url: string): number | null {
  const at = url.indexOf(BASE64);
  if (!url.startsWith('data:image/jpeg') || at < 0) return null;
  const text = url.slice(at + BASE64.length, at + BASE64.length + HEAD_CHARS);
  let head: Uint8Array;
  try {
    head = base64ToBytes(text.slice(0, text.length - (text.length % 4)));
  } catch {
    return null;
  }
  const byte = (i: number): number => head[i] ?? 0;
  if (byte(0) !== 0xff || byte(1) !== 0xd8) return null;
  let i = 2;
  while (i + 8 < head.length) {
    if (byte(i) !== 0xff) return null;
    const marker = byte(i + 1);
    // A marker may be padded with fill bytes.
    if (marker === 0xff) { i++; continue; }
    // A start of frame holds the sample precision, the height, then the width; three markers of its
    // range are tables.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return Math.max((byte(i + 5) << 8) | byte(i + 6), (byte(i + 7) << 8) | byte(i + 8));
    }
    const length = (byte(i + 2) << 8) | byte(i + 3);
    // The picture's data starts at the scan: a frame would have stood before it.
    if (marker === 0xda || length < 2) return null;
    i += 2 + length;
  }
  return null;
}
