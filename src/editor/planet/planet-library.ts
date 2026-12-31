/**
 * My planets as the planet windows use it: the library's reads and writes (`io/storage/planet-library.ts`),
 * a planet file read into it or written out of it, a copy under its translated name and a planet read
 * from a video opened as a draft. Each verb raises its own failure notice.
 */
import type { Locale } from '../../core/model/locale';
import { translate } from '../../i18n/context';
import { keptCopy } from '../../i18n/terms/host-copy';
import { showToast } from '../../platform/channels/toast-bus';
import { downloadJSON, exportFileName, safeName } from '../../io/export/download';
import { fileHeldBack, noteDownloadStarted } from '../export/delivery/place-delivery';
import { clampName, readPlanetFile, writePlanetFile } from '../../io/save/planet-codec';
import { MAP_FILE_FORMAT } from '../../io/save/format';
import { parseSave } from '../../io/save/parse';
import { ImportError } from '../../io/save/admission/import-error';
import { readImportText } from '../../io/save/admission/read-blob';
import type { HandedImport } from '../../state/slices/shell';
import {
  adoptPlanet, duplicatePlanet, listPlanets, onPlanetLibraryChange, planetEntryFor, planetLibraryVersion,
  removePlanet, renamePlanet, savePlanet, shownAs, type PlanetEntry,
} from '../../io/storage/planet-library';
import type { PlanetDraft } from '../operations/planet-session';
import type { ScanOutcome } from '../../pipelines/planet-scan';
import { defaultPlanetName, shownEntryName } from './planet-names';

export {
  adoptPlanet, duplicatePlanet, listPlanets, onPlanetLibraryChange, planetEntryFor, planetLibraryVersion, removePlanet, renamePlanet, savePlanet,
  type PlanetEntry,
};

/** The library's entries as a surface shows them: each under its approved name, or its default name
 *  while that is unchecked or refused. */
export function shownPlanetEntries(locale: Locale): PlanetEntry[] {
  return listPlanets().map((e, i) => { const shown = shownEntryName(e, i, locale); return shown === e.name ? e : shownAs(e, shown); });
}

function storeImportedPlanet(read: ReturnType<typeof readPlanetFile>, locale: Locale): PlanetEntry | null {
  const entries = listPlanets();
  const same = entries.find((e) => e.template.id === read.template.id);
  if (same) return same;
  // The file's own name waits for the text check; the default name needs none.
  const named = read.name.trim();
  const saved = savePlanet(named || defaultPlanetName(locale, entries.length), read.template, { nameReviewed: !named });
  if (!saved.ok) { showToast(translate(keptCopy('planet.save_failed')), 'error'); return null; }
  return saved.entry;
}

/** Whether `text` is a JSON map save (an exported map file naming `MAP_FILE_FORMAT`, or an earlier
 *  save without a `format` field whose envelope `parseSave` recognizes as a map). */
function isMapSaveText(text: string): boolean {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return false; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as { format?: unknown };
  if (obj.format === MAP_FILE_FORMAT) return true;
  if (obj.format !== undefined) return false;
  try {
    parseSave(obj);
    return true;
  } catch (err) {
    return err instanceof ImportError && (err.code === 'future-version' || err.code === 'incompatible-template');
  }
}

/** The entry a planet file names in the library: the existing entry for its planet, or a new one under
 *  the file's name (unreviewed until the text check settles it) or the next default name. Null when the
 *  file cannot be read or saved, which has been said. */
export async function importPlanetFile(file: File, locale: Locale): Promise<PlanetEntry | null> {
  let read: ReturnType<typeof readPlanetFile>;
  try {
    const text = await readImportText(file);
    if (text === null) throw new Error('planet file past the import limit');
    read = readPlanetFile(text);
  } catch { showToast(translate('planet.import_failed'), 'error'); return null; }
  return storeImportedPlanet(read, locale);
}

/** Outcome of reading a file picked from Change Planet's planet-file picker: added or found in My
 *  planets, recognized as a map save to redirect to Import map, or refused (already reported). */
export type PlanetPickImport =
  | { kind: 'imported'; entry: PlanetEntry }
  | { kind: 'redirect'; hand: HandedImport }
  | { kind: 'failed' };

/** Reads a file chosen via "From a planet file": imports a valid planet file, hands back a redirect
 *  when the file is a map save JSON instead, and otherwise refuses with `planet.import_failed`. */
export async function importPickedPlanetFile(file: File, locale: Locale): Promise<PlanetPickImport> {
  let text: string | null;
  try {
    text = await readImportText(file);
  } catch {
    showToast(translate('planet.import_failed'), 'error');
    return { kind: 'failed' };
  }
  if (text === null) {
    showToast(translate('planet.import_failed'), 'error');
    return { kind: 'failed' };
  }
  let read: ReturnType<typeof readPlanetFile>;
  try {
    read = readPlanetFile(text);
  } catch {
    if (isMapSaveText(text)) return { kind: 'redirect', hand: { kind: 'map', file } };
    showToast(translate('planet.import_failed'), 'error');
    return { kind: 'failed' };
  }
  const entry = storeImportedPlanet(read, locale);
  return entry ? { kind: 'imported', entry } : { kind: 'failed' };
}

/** A copy of `entry` under the copy name; null when it could not be saved, which has been said. */
export function duplicatePlanetEntry(entry: PlanetEntry): PlanetEntry | null {
  const copy = duplicatePlanet(entry.entryId, clampName(translate('planet.copy_suffix', { name: entry.name })));
  if (!copy) showToast(translate(keptCopy('planet.save_failed')), 'error');
  return copy;
}

/** Renames an entry; whether the library took it, a refusal said. */
export function renamePlanetEntry(entry: PlanetEntry, name: string): boolean {
  const ok = renamePlanet(entry.entryId, name);
  if (!ok) showToast(translate(keptCopy('planet.save_failed')), 'error');
  return ok;
}

/** Removes an entry; whether the library took it, a refusal said. */
export function removePlanetEntry(entry: PlanetEntry): boolean {
  const ok = removePlanet(entry.entryId);
  if (!ok) showToast(translate(keptCopy('planet.save_failed')), 'error');
  return ok;
}

/** Downloads `entry` as a planet file; where no file reaches the player they are told so. */
export function downloadPlanetFile(entry: PlanetEntry): void {
  if (fileHeldBack()) return;
  downloadJSON(writePlanetFile(entry.name, entry.template), exportFileName([safeName(entry.name)], 'planet.json'));
  noteDownloadStarted('file');
}

/** A planet read from a video, as the planet editor opens it: a new planet with its cells to check. */
export function draftFromScan(outcome: ScanOutcome): PlanetDraft {
  return {
    template: outcome.template, rimSand: outcome.rimSand,
    review: { cells: outcome.review, landmark: outcome.landmark !== null, unplaced: outcome.unplaced },
  };
}
