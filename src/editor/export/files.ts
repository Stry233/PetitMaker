// The files the editor hands out and takes back that are not maps: a 3D still, the keymap and the
// stored text of a map this build cannot read.
import { CARD_3D_CELL_ASPECT } from '../../io/export/layout/compose';
import { downloadBlob, downloadJSON, downloadsReach, exportFileName } from '../../io/export/download';
import { copyPictureOut, fileHeldBack, noteDownloadStarted, placeCopiesPictures } from './delivery/place-delivery';
import { tellMapDownload } from './delivery/map-download-notice';
import { readImportText } from '../../io/save/admission/read-blob';
import { dataUrlToBlob } from '../../platform/remote/data-url';
import { serializeKeybinds } from '../../io/save/keymap-codec';
import type { Overrides } from '../../state/keymap/resolve';
import { useEditorStore } from '../../state/store';
import { liveMaps } from '../live/tab-map';
import { mapFileName } from './map-file-name';
import { downloadUnopenedMap } from './json-export';
import { reviewTagsOf } from '../review/edition-review';
import { givenNameIssue } from '../review/text-review';

/** A 3D view that can be photographed: whole, or cropped to the largest centred box of an aspect
 *  (width over height); each a PNG data URL, empty when the view has no picture to give. */
interface View3dCapture {
  captureImage: () => string;
  captureFramed: (aspect: number) => string;
}

interface View3dExportHooks {
  /** The responsibility notice; resolves whether it was confirmed. A still carries no share code. */
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
}

/** Whether the 3D preview hands out a still here: as a download, or onto the clipboard where the
 *  place refuses downloads and pictures copy there. */
export function offersView3dStill(): boolean {
  return downloadsReach() || placeCopiesPictures();
}

/** Hands out a still of the 3D preview as it stands when asked, once the notice was confirmed: the
 *  slice an export shot takes while one is being set (`preview3DEdit`), else the whole view. It is
 *  downloaded, or copied where the place refuses downloads and pictures copy there, in the press that
 *  confirmed the notice. Whether a file was written or the picture copied; neither is in an edition
 *  without downloads. */
export async function exportView3d(view: View3dCapture, hooks: View3dExportHooks): Promise<boolean> {
  if (!offersView3dStill()) return false;
  const framed = useEditorStore.getState().preview3DEdit !== null;
  const url = framed ? view.captureFramed(CARD_3D_CELL_ASPECT) : view.captureImage();
  if (!url || !await hooks.confirmNotice(false)) return false;
  if (placeCopiesPictures()) return copyPictureOut(dataUrlToBlob(url));
  const { gridState, locale } = useEditorStore.getState();
  downloadBlob(dataUrlToBlob(url), gridState ? mapFileName(gridState, { kind: 'still' }, locale) : exportFileName(['3d', Date.now()], 'png'));
  tellMapDownload('');
  return true;
}

/** Downloads the keymap overrides as a keybinds file; where no file reaches the player they are told so. */
export function downloadKeymap(overrides: Overrides): void {
  if (fileHeldBack()) return;
  downloadJSON(serializeKeybinds(overrides), exportFileName(['keybinds'], 'json'));
  noteDownloadStarted('file');
}

interface StoredTextExportHooks {
  /** The responsibility notice; resolves whether it was confirmed. */
  confirmNotice: () => Promise<boolean>;
}

/** Downloads the stored text of map `id`, which this build cannot read, exactly as the browser holds
 *  it, once the notice was confirmed. How it ended: `written`; `held`, with the player told so, where
 *  no file reaches them; `none` where the browser holds no text for the map; `declined` where the
 *  notice was not accepted. */
export async function downloadStoredMapText(id: string, hooks: StoredTextExportHooks): Promise<'written' | 'held' | 'none' | 'declined'> {
  if (fileHeldBack()) return 'held';
  const text = await liveMaps().rawText(id);
  if (text === null) return 'none';
  if (!await hooks.confirmNotice()) return 'declined';
  downloadBlob(new Blob([text], { type: 'text/plain' }), exportFileName(['map', id], 'txt'));
  noteDownloadStarted('file');
  return 'written';
}

/** Downloads stored map `id` as a map file, read into a state and never opened in the editor, once
 *  the notice was confirmed: what a page offers after its visits ended without a leave, where
 *  opening the map again is what may have ended them. The file is the one Save and share would
 *  write of the map (`json-export.ts:downloadUnopenedMap`): its words pass the text check first,
 *  a custom tag travelling only once approved and the title and description only where both
 *  passed. No picture of the map exists without building its drawings, so the map check an export
 *  of the open map runs is not run here. Ends as `downloadStoredMapText` does, or `refused` where
 *  the file was not written, which the visitor is told. */
export async function downloadStoredMapFile(id: string, hooks: StoredTextExportHooks): Promise<'written' | 'held' | 'none' | 'declined' | 'refused'> {
  if (fileHeldBack()) return 'held';
  const read = await liveMaps().read(id);
  if (typeof read === 'string') return 'none';
  if (!await hooks.confirmNotice()) return 'declined';
  const { state } = read.opened;
  await reviewTagsOf(state.annotations?.customTags ?? []);
  let notes = true;
  for (const field of ['title', 'description'] as const) {
    if (await givenNameIssue(state.notes?.[field] ?? '', '', field)) notes = false;
  }
  if (!downloadUnopenedMap(state, notes)) return 'refused';
  noteDownloadStarted('file');
  return 'written';
}

/** A keybinds file's text, for `keymap.import`; null for a file past the import limit, which is never read. */
export function readKeymapText(file: Blob): Promise<string | null> {
  return readImportText(file);
}
