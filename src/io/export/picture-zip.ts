/**
 * Several share pictures as one zip, as a split blueprint set downloads: the PNGs stored as they are,
 * since they are compressed already, under names whose order is the pictures' order, which the zip
 * import reads them in (`io/import/archive.ts`).
 */
import { zipSync } from 'fflate';
import { readBlob } from '../import/read-blob';
import { exportFileName } from './download';

/** The file name of picture `index` (from 0) of `count` under `parts`: its number zero-padded to the
 *  count's width, so the names sort in picture order as text and as numbers alike. */
export function pictureFileName(parts: readonly (string | number)[], index: number, count: number): string {
  return exportFileName([...parts, String(index + 1).padStart(String(count).length, '0')], 'png');
}

/** One zip of `pictures`, each stored under its name in the order given. */
export async function zipPictures(pictures: readonly { name: string; blob: Blob }[]): Promise<Blob> {
  const entries: Record<string, Uint8Array> = {};
  for (const { name, blob } of pictures) entries[name] = new Uint8Array(await readBlob(blob, 'bytes'));
  return new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' });
}
