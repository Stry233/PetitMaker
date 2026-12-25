/**
 * What the app says once a download of the live map was started. Where a download reaches the player
 * it is the flow's own words. Where the page cannot tell that one arrives
 * (`io/export/download.ts:downloadsUntold`), the notice names the map's link as the second way out
 * and carries it as its answer, on the shelf at the window's lower edge.
 */
import { translate } from '../../../i18n/context';
import { showToast } from '../../../platform/channels/toast-bus';
import { useEditorStore } from '../../../state/store';
import { givenNameIssue } from '../../review/text-review';
import { copyMapLink, downloadedNotice, placeSecondLink, type MapLinkChoices } from './place-delivery';

/** Whether the words the live map's link carries, its title and description, may go: the check a
 *  field's commit runs on each, answered at once for words this page already approved. */
async function linkWordsCleared(): Promise<boolean> {
  const notes = useEditorStore.getState().gridState?.notes;
  const issues = await Promise.all((['title', 'description'] as const).map((field) => givenNameIssue(notes?.[field] ?? '', '', field)));
  return issues.every((issue) => issue === null);
}

/** Says a download of the live map was started: `done`, the flow's own words, where it reaches the
 *  player, and nothing where those are empty. Where the page cannot tell, the notice's answer copies
 *  the map's link from inside its press, as the control in Save and share does, carrying what the
 *  download carried (`carried`: a map file written without its title and description or without its
 *  annotations is answered by a link without them, which then waits on no check). A link whose words
 *  the check holds is not copied, and Save and share opens at the file, where those words stand in
 *  their fields with the check's notice and the link beside the export. */
export function tellMapDownload(done: string, carried: MapLinkChoices = {}): void {
  const text = downloadedNotice(done);
  if (!text) return;
  const second = placeSecondLink();
  if (!second) { showToast(text, 'info'); return; }
  showToast(text, 'info', {
    label: translate(second.labelKey),
    shelf: true,
    run: () => {
      // Started before anything is awaited: the clipboard takes a write only from inside the press.
      const cleared = carried.notes === false ? Promise.resolve(true) : linkWordsCleared();
      void copyMapLink(cleared, carried);
      void cleared.then((may) => { if (!may) useEditorStore.getState().openShare('keep'); });
    },
  });
}
