/** The manifest an exported file ends with, a map's and a blueprint file's alike: what exported it
 *  and when, and a code that tells an edit made afterwards. No reader needs it to open a file. */
import { crc32 } from '../../../core/base/crc32';
import { APP_VERSION } from '../../../platform/build/build-info';
import { catalogHash } from './catalog-signature';

/** What every exported file states of its export; a kind of file adds what only it can state. */
export interface FileManifest {
  /** The version of the app that wrote the file. */
  appVersion: string;
  /** The signature of the catalog the exporting app held (`catalog-signature.ts:catalogHash`). */
  catalogHash: number;
  /** When the file was written, as ISO 8601 text. */
  exportedAt: string;
  /** CRC of the file excluding this field. Detects edits but cannot authenticate or recover content. */
  integrity?: string;
}

/** The manifest of an export made now, before its integrity code. */
export function exportManifest(): FileManifest {
  return { appVersion: APP_VERSION, catalogHash: catalogHash(), exportedAt: new Date().toISOString() };
}

const enc = new TextEncoder();

/** 8-hex-digit CRC-32 over a value's compact JSON. Format-independent (whitespace/pretty-print
 *  never enter it) so it survives re-formatting but changes on any content edit. */
function crcHex(v: unknown): string {
  return (crc32(enc.encode(JSON.stringify(v))) >>> 0).toString(16).padStart(8, '0');
}

/** Writes the integrity code into `file`'s manifest: the checksum covers every field except itself,
 *  so the file is complete before it is sealed. */
export function sealFile(file: { manifest: { integrity?: string } }): void {
  delete file.manifest.integrity;
  file.manifest.integrity = crcHex(file);
}

/** Whether a file still reads as it was exported: 'absent' when it carries no code to check (made by
 *  hand, written before files carried one, or a plain autosave), 'modified' when it was edited after
 *  export, 'ok' when intact. */
export type FileIntegrity = 'ok' | 'modified' | 'absent';

/** Checks a parsed file's integrity code. A manifest of any other shape reads as no code, and no
 *  answer keeps a file from opening. */
export function verifyIntegrity(parsed: unknown): FileIntegrity {
  if (!parsed || typeof parsed !== 'object') return 'absent';
  const manifest = (parsed as { manifest?: unknown }).manifest;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return 'absent';
  const stored = (manifest as { integrity?: unknown }).integrity;
  if (typeof stored !== 'string') return 'absent';
  // Copy only the containers whose keys change; nested values retain their serialized ordering.
  const clone = { ...parsed, manifest: { ...manifest } as Record<string, unknown> };
  delete clone.manifest.integrity;
  return crcHex(clone) === stored ? 'ok' : 'modified';
}
