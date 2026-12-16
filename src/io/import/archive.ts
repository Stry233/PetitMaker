/**
 * A zip of share pictures, as a split blueprint set downloads: its pictures in name order, each read out
 * of the zip only when its turn comes, so at most one picture's bytes stand beside the zip's. A zip holding
 * anything but pictures is refused whole; the folders and dot files an archiver adds by itself are not
 * its content.
 */
import { unzipSync, type UnzipFileInfo } from 'fflate';
import { BLUEPRINT_FILE_MAX_RECORDS } from '../blueprint/format';
import { MAX_ARCHIVE_BYTES, MAX_IMPORT_BYTES } from '../save/admission/limits';
import { readBlob } from '../save/admission/read-blob';

/** One picture of the zip, read out when `open` is called; never throws. */
export interface ArchivePicture { name: string; open: () => File }

/** What a zip holds: its pictures, or why it is refused. */
export type ArchiveRead = { pictures: ArchivePicture[] } | { refusal: 'too-large' | 'not-pictures' };

const PICTURE_TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

/** The last part of an entry's path. */
const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** A folder entry, or an entry an archiver writes beside the files it was given (macOS's resource forks
 *  and Finder records, Windows's thumbnail caches). */
function archiverOwn(path: string): boolean {
  const base = baseName(path);
  return path.endsWith('/') || path.startsWith('__MACOSX/') || base.startsWith('.') || base.toLowerCase() === 'thumbs.db';
}

const pictureType = (path: string): string | undefined => PICTURE_TYPES[/\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''];

/** The pictures `file` holds in name order, numbers counted as numbers; never throws. */
export async function readArchive(file: Blob): Promise<ArchiveRead> {
  if (file.size > MAX_ARCHIVE_BYTES) return { refusal: 'too-large' };
  let bytes: Uint8Array;
  const entries: UnzipFileInfo[] = [];
  try {
    bytes = new Uint8Array(await readBlob(file, 'bytes'));
    // A listing pass: the filter sees every entry and inflates none.
    unzipSync(bytes, { filter: (entry) => { entries.push(entry); return false; } });
  } catch {
    return { refusal: 'not-pictures' };
  }
  const content = entries.filter((e) => !archiverOwn(e.name));
  if (content.length === 0 || content.some((e) => !pictureType(e.name))) return { refusal: 'not-pictures' };
  // Every picture holds at least one blueprint, so no set the library could take needs more.
  if (content.length > BLUEPRINT_FILE_MAX_RECORDS || content.some((e) => e.originalSize > MAX_IMPORT_BYTES)) return { refusal: 'too-large' };
  const names = content.map((e) => e.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return {
    pictures: names.map((name) => ({
      name: baseName(name),
      open: () => {
        let out: Uint8Array<ArrayBuffer> = new Uint8Array(0);
        // A damaged entry reads as an empty picture, which its decode refuses.
        try { out = unzipSync(bytes, { filter: (entry) => entry.name === name })[name] ?? out; } catch { /* left empty */ }
        return new File([out], baseName(name), { type: pictureType(name) ?? '' });
      },
    })),
  };
}
