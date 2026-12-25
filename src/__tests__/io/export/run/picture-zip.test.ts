import { describe, expect, it } from 'vitest';
import { pictureFileName, pictureZipBytes, pictureZipRefusal, zipPictures } from '../../../../io/export/run/picture-zip';
import { readArchive } from '../../../../io/import/archive';
import { MAX_ARCHIVE_BYTES, MAX_IMPORT_BYTES } from '../../../../io/save/admission/limits';

/** A picture of `size` bytes that is only measured, never read. */
const sized = (size: number, name = 'plot.png') => ({ name, blob: { size } as Blob });

describe('a zip of share pictures', () => {
  it('[BLUE-11] is refused before it is written when one picture or the whole zip is past what the import reads', () => {
    expect(pictureZipRefusal([sized(MAX_IMPORT_BYTES), sized(1)])).toBeNull();
    expect(pictureZipRefusal([sized(MAX_IMPORT_BYTES + 1), sized(1)])).toBe('too-large');
    // Eight pictures of an eighth of the zip's limit each, every one within what the import reads.
    const piece = MAX_ARCHIVE_BYTES / 8;
    expect(piece).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
    expect(pictureZipRefusal(Array.from({ length: 7 }, () => sized(piece)))).toBeNull();
    // The pictures alone fill the limit, so the zip's own records carry it past.
    expect(pictureZipRefusal(Array.from({ length: 8 }, () => sized(piece)))).toBe('too-large');
  });

  it('[BLUE-11] is measured as it is written, and reads back in picture order', async () => {
    const pictures = [7, 300, 1].map((bytes, i) => ({
      name: pictureFileName(['Jardin d’été 花园'], i, 3), blob: new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
    }));
    const zip = await zipPictures(pictures);
    expect(zip.size).toBe(pictureZipBytes(pictures));
    const read = await readArchive(zip);
    expect('pictures' in read ? read.pictures.map((p) => p.name) : read.refusal).toEqual(pictures.map((p) => p.name));
  });
});
