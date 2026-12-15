/*
 * Pictures the user attaches to an order: read from the file picker or clipboard, scaled so the long side
 * is at most `MAX_SIDE`, and encoded as a data URL every provider dialect accepts.
 */

/** Pictures one order may carry. */
export const MAX_PICTURES = 4;

/** The long side a picture is scaled down to, the most the providers read without shrinking it again. */
const MAX_SIDE = 1568;

/** The image files among `files`. */
export function pictureFiles(files: Iterable<File> | ArrayLike<File> | null | undefined): File[] {
  return files ? Array.from(files).filter((f) => f.type.startsWith('image/')) : [];
}

/** The long side of the thumbnail the record keeps, small enough to store with the session. */
const THUMB_SIDE = 160;

/** An attached picture: what the model is sent, and the thumbnail the record keeps (the runner's `OrderPicture`). */
export interface Picture { src: string; thumb: string }

/** `file` as the picture the model reads and the thumbnail the history shows. */
export async function readPicture(file: File): Promise<Picture> {
  const bitmap = await createImageBitmap(file);
  try {
    const png = file.type === 'image/png';
    return { src: encode(bitmap, MAX_SIDE, png, 0.85), thumb: encode(bitmap, THUMB_SIDE, false, 0.7) };
  } finally {
    bitmap.close();
  }
}

/** `bitmap` scaled so its long side is at most `side`; JPEG unless `png`, which keeps transparency. */
function encode(bitmap: ImageBitmap, side: number, png: boolean, quality: number): string {
  {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    if (!png) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    return png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality);
  }
}
