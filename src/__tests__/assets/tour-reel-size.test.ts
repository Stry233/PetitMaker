// The tour card's enlarge cap and Help's figure width read REEL_SIZE as each reel's real frame, so a
// file recorded at another size is stretched; every shipped MP4 and poster must be exactly that size.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REEL_SIZE, type ReelForm } from '../../assets/tour/reel-set';

const TOUR = join(__dirname, '../../assets/tour');

/** Width and height of an MP4's first video track, from its `tkhd` box (16.16 fixed point). */
function mp4Size(bytes: Buffer): { w: number; h: number } {
  const walk = (from: number, to: number): { w: number; h: number } | null => {
    for (let at = from; at + 8 <= to;) {
      const size = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
      const end = size === 0 ? to : at + size;
      if (size < 8 && size !== 0) return null;
      if (type === 'moov' || type === 'trak') {
        const found = walk(at + 8, end);
        if (found) return found;
      } else if (type === 'tkhd') {
        const w = bytes.readUInt32BE(end - 8) / 65536, h = bytes.readUInt32BE(end - 4) / 65536;
        if (w > 0 && h > 0) return { w, h };
      }
      at = end;
    }
    return null;
  };
  const size = walk(0, bytes.length);
  if (!size) throw new Error('no video track header');
  return size;
}

/** Width and height of a baseline or progressive JPEG, from its first start-of-frame marker. */
function jpgSize(bytes: Buffer): { w: number; h: number } {
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) { at++; continue; }
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc3) return { h: bytes.readUInt16BE(at + 5), w: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error('no start-of-frame marker');
}

const sets = readdirSync(TOUR).filter((locale) => statSync(join(TOUR, locale)).isDirectory())
  .flatMap((locale) => readdirSync(join(TOUR, locale)).map((form) => ({ locale, form: form as ReelForm })));

describe('every shipped tour reel is recorded at its form’s REEL_SIZE', () => {
  it.each(sets)('$locale/$form', ({ locale, form }) => {
    const want = REEL_SIZE[form];
    expect(want, `${form} is a reel form`).toBeDefined();
    const dir = join(TOUR, locale, form);
    for (const file of readdirSync(dir)) {
      if (file.endsWith('.mp4')) expect(mp4Size(readFileSync(join(dir, file))), file).toEqual(want);
      if (file.endsWith('.jpg')) expect(jpgSize(readFileSync(join(dir, file))), file).toEqual(want);
    }
  });
});
