/**
 * Several share pictures as one zip, as a split blueprint set downloads: the PNGs stored as they are,
 * since they are compressed already, under names whose order is the pictures' order, which the zip
 * import reads them in (`io/import/archive.ts`).
 */
import { zipSync } from 'fflate';
import { BLUEPRINT_FILE_MAX_RECORDS } from '../../blueprint/format';
import { readBlob } from '../../save/admission/read-blob';
import { MAX_ARCHIVE_BYTES, MAX_IMPORT_BYTES } from '../../save/admission/limits';
import { exportFileName } from '../download';

/** The file name of picture `index` (from 0) of `count` under `parts`: its number zero-padded to the
 *  count's width, so the names sort in picture order as text and as numbers alike. */
export function pictureFileName(parts: readonly (string | number)[], index: number, count: number): string {
  return exportFileName([...parts, String(index + 1).padStart(String(count).length, '0')], 'png');
}

/** Why the zip import would not read a zip of pictures: more pictures than it takes, or more bytes
 *  than it reads, in the zip or in one picture. */
type PictureZipRefusal = 'too-many' | 'too-large';

/** A stored entry's bytes beside its picture's and its name's, which it writes twice: the local header
 *  and the central directory's record. */
const ENTRY_BYTES = 30 + 46;
/** The bytes that end a zip. */
const END_BYTES = 22;

/** The size in bytes of the zip `zipPictures` makes of `pictures`, told from their sizes and names. */
export function pictureZipBytes(pictures: readonly { name: string; blob: Blob }[]): number {
  const names = new TextEncoder();
  return pictures.reduce((sum, { name, blob }) => sum + blob.size + ENTRY_BYTES + 2 * names.encode(name).length, END_BYTES);
}

/** Why the zip import (`io/import/archive.ts`) would refuse the zip `zipPictures` makes of `pictures`,
 *  or null when it would read it; told before any picture is read. It bounds pictures meant to be
 *  imported: a zip of pictures that carry no code is for no reader of ours. */
export function pictureZipRefusal(pictures: readonly { name: string; blob: Blob }[]): PictureZipRefusal | null {
  if (pictures.length > BLUEPRINT_FILE_MAX_RECORDS) return 'too-many';
  if (pictures.some(({ blob }) => blob.size > MAX_IMPORT_BYTES)) return 'too-large';
  return pictureZipBytes(pictures) > MAX_ARCHIVE_BYTES ? 'too-large' : null;
}

/** One zip of `pictures`, each stored under its name in the order given. */
export async function zipPictures(pictures: readonly { name: string; blob: Blob }[]): Promise<Blob> {
  const entries: Record<string, Uint8Array> = {};
  for (const { name, blob } of pictures) entries[name] = new Uint8Array(await readBlob(blob, 'bytes'));
  return new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' });
}
