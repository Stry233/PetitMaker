/** Export file names and the browser download of a finished Blob or JSON string. */
import { SUPPORTS_DOWNLOADS } from '../../platform/build/edition';
import { placeTraits } from '../../platform/host/web-host-place';

/** Whether the page hands a file out by a download here: false in an edition without downloads and where
 *  the page runs in a client in which a download is known never to arrive (`platform/host/web-host-place.ts`).
 *  A flow asks before it works, and offers what does reach the player in that place. */
export function downloadsReach(): boolean {
  return SUPPORTS_DOWNLOADS && placeTraits().downloads !== 'never';
}

/** Whether a download is started here without the page being able to tell that it arrives: the flow
 *  works as in a browser, and what it says afterwards claims only that the download was started. */
export function downloadsUntold(): boolean {
  return SUPPORTS_DOWNLOADS && placeTraits().downloads === 'untold';
}

/** A file-name fragment every platform takes: letters with the marks they carry (a Thai vowel, an
 *  accent written apart), digits, underscore and hyphen; a run of anything else becomes one hyphen,
 *  and a name left with none of them becomes `fallback`. */
export function safeName(name: string, fallback = 'planet'): string {
  return name.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || fallback;
}

/** Every file the app hands out is named `petitmaker-<part>-<part>.<ext>`. */
export function exportFileName(parts: readonly (string | number)[], ext: string): string {
  return `${['petitmaker', ...parts].join('-')}.${ext}`;
}

/** How long a download's object URL stays readable after its click, in ms: a browser that asks
 *  before saving and a desktop download manager that takes the file over fetch it well after. */
const DOWNLOAD_URL_LIFETIME_MS = 60_000;

/**
 * Trigger a browser download for an arbitrary Blob. None is started in a place where one never arrives
 * (`platform/host/web-host-place.ts`); a flow asks `downloadsReach` first, so it never reports a file
 * that did not arrive. Its one object URL is revoked on a timer, so the Blob is held for a minute after the click.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (placeTraits().downloads === 'never') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => document.body.removeChild(a), 100);
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

/**
 * Download a JSON string as a `.json` file, as `downloadBlob` does.
 */
export function downloadJSON(json: string, filename: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  downloadBlob(blob, filename);
}
