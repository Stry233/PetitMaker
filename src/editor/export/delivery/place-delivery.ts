/**
 * What stands in a download's place where one does not reach the player: an edition that downloads,
 * shown by a host's client that refuses them (`platform/host/web-host-place.ts`). The finished picture
 * goes onto the clipboard where pictures copy there, and the map goes as a link to the app's own
 * site, where a browser saves files; a file neither can carry is not started, and the player is told
 * what they can do. Nothing here marks the map exported: a clipboard keeps nothing for long.
 */
import { downloadsReach, downloadsUntold } from '../../../io/export/download';
import { mapSiteLinkOf, withoutNotes } from '../../../io/share';
import { translate } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import { LEGAL } from '../../../legal/config';
import { SUPPORTS_CLIPBOARD, SUPPORTS_DOWNLOADS } from '../../../platform/build/edition';
import { showToast } from '../../../platform/channels/toast-bus';
import { copyPicture, copyTextOnceReady } from '../../../platform/device/clipboard';
import { placeTraits } from '../../../platform/host/web-host-place';
import { linkPress, type LinkMapVerdict, type WindowMapCheck } from './link-map-check';
import { liveMapLink } from './live-map-link';
import { designNotesParts, type MapLinkExtras } from '../design-notes';
import { needsTextReview, type TextPart } from '../../../pipelines/moderation/facts';
import { textReviewKey, type ReviewIssue } from '../../review/text-review';
import { useEditorStore } from '../../../state/store';

/** Sends a readied picture from the player's next press on `button`, inside that press's own listener. */
type PictureTap = (button: HTMLElement, signal: AbortSignal) => Promise<void>;

/** A way the share picture leaves in a download's place. */
interface PlacePictureDelivery {
  id: string;
  labelKey: I18nKey;
  /** What the control reads once the picture is ready and waits for the press that sends it. */
  tapKey: I18nKey;
  /** What the app says once the picture left this way. */
  doneKey: I18nKey;
  /** What it hands over can still be lost, so the map is not marked exported. */
  volatile: true;
  send: (image: Blob) => Promise<PictureTap>;
}

/** What a map link carries besides the map: its title and description, its planning annotations, and its design notes.
 *  `composing`: the words the link carries are being composed (an input method's candidate stands).
 *  `checked`: given by a window that shows the map check's line, its verdict on the pictures the link
 *  carries (null while it has none); the press reads it instead of checking the map itself. */
export interface MapLinkChoices extends MapLinkExtras { notes?: boolean; annotations?: boolean; composing?: boolean; checked?: WindowMapCheck | null }

/** The map as a link, in a download's place. */
interface PlaceMapLink {
  labelKey: I18nKey;
  /** Copies the link from the press it is called in; `cleared` answers, later, whether the words the
   *  link carries may go. The map check an export runs holds it as it holds the export. */
  share: typeof copyMapLink;
  /** The copy starts in the press that asked for it, before the words' check has answered. */
  inPress: true;
}

/** Whether this edition downloads and the place it is shown in refuses them. */
export function placeHoldsFiles(): boolean {
  return SUPPORTS_DOWNLOADS && !downloadsReach();
}

/** Whether a picture goes onto the clipboard here in a download's place. */
export function placeCopiesPictures(): boolean {
  return placeHoldsFiles() && SUPPORTS_CLIPBOARD && placeTraits().pictureCopy;
}

/** Copies `image` in the press it is called from and says how it went; whether the clipboard took it. */
export async function copyPictureOut(image: Blob): Promise<boolean> {
  const landed = await copyPicture(image);
  showToast(translate(landed ? 'delivery.picture_copied' : 'delivery.picture_copy_failed'), landed ? 'info' : 'error');
  return landed;
}

/** The tap that copies `image`: a browser takes a picture only inside a press, and rendering outlasts
 *  the press that asked for it. A refused copy says so and leaves the control armed for another press. */
const copyTap = (image: Blob): PictureTap => (button, signal) => new Promise<void>((resolve, reject) => {
  const press = (): void => {
    void copyPicture(image).then((landed) => {
      if (signal.aborted) return;
      if (!landed) { showToast(translate('delivery.picture_copy_failed'), 'error'); return; }
      button.removeEventListener('click', press);
      resolve();
    });
  };
  button.addEventListener('click', press, { signal });
  signal.addEventListener('abort', () => reject(signal.reason instanceof Error ? signal.reason : new Error('The copy was let go')), { once: true });
});

/** `key` where "a browser" is somewhere else than the place, and `inBrowser`, the same said to a player
 *  who is in a browser already, where the place is one (`PlaceTraits.ownBrowser`). */
const placed = (key: I18nKey, inBrowser: I18nKey): I18nKey => (placeTraits().ownBrowser ? inBrowser : key);

/** How often a press waiting for a composition to end reads the words again, in milliseconds. */
const COMPOSING_POLL_MS = 100;

/** The title and description a link of `choices` carries from the live map, and its design notes, as the text check takes them. */
function carriedWords({ notes = true, designNotes }: MapLinkChoices): TextPart[] {
  const words = useEditorStore.getState().gridState?.notes;
  const typed = notes && words ? (['title', 'description'] as const).map((field) => ({ field, text: words[field] ?? '' })).filter((part) => needsTextReview(part.text)) : [];
  return [...typed, ...designNotesParts(designNotes)];
}

/** Copies a link that opens the live map on the app's own site, and says how it went: copied, with
 *  what to do with it; too large for a link; held by the map check, in the words an export held by it
 *  stands under where no window's check line says them (`MapLinkChoices.checked`); copied where that
 *  check could not finish, in the words the export says then; or refused by the clipboard. The caller calls it in the press that asked and awaits nothing first: an
 *  engine that takes a write only from a press has it started at once, the link made and the map
 *  checked inside it (`clipboard.ts:copyTextOnceReady`). `cleared`, where given, answers whether the
 *  words the link carries may go: a link whose words may not is neither made nor copied, and its
 *  caller says why. The map check (`link-map-check.ts`) is the window's verdict where it gives one on
 *  the pictures the link carries, else it starts with the press, and it reads the map as the link
 *  carries it once `cleared` answered; a stopped check copies nothing and says nothing. `notes`
 *  false leaves the map's title and description out of the link and `annotations` false its planning
 *  annotations, as a map file written without them leaves them out; an image import's protected
 *  originals stay (`io/share/notes-last.ts`); `designNotes` are carried where they fit, and the toast says so where they did not. Choices given as a function are read once `cleared`
 *  answers. The link carries only words that passed: words typed or switched on after `cleared`
 *  answered are given to `checkWords` (a check stopped before it answered is asked again), and
 *  without it the link is not copied. Resolves to the issue of words that held the link at that
 *  check, else null. */
export async function copyMapLink(
  cleared: Promise<boolean> = Promise.resolve(true), choices: MapLinkChoices | (() => MapLinkChoices) = {},
  checkWords?: (parts: TextPart[]) => Promise<ReviewIssue | null | 'stopped'>,
): Promise<ReviewIssue | null> {
  const read = (): MapLinkChoices => (typeof choices === 'function' ? choices() : choices);
  const first = read();
  const press = linkPress(first.annotations ?? true, first.checked);
  let verdict = 'clear' as LinkMapVerdict;
  let held = false;
  // The words that passed: with `checkWords` none yet, so the words the link carries are asked of it
  // (a check of the same words answers from the one before); without it, those standing once `cleared` said yes.
  let passed: string | null = null;
  // Why words checked after `cleared` held the link, where they did.
  let wordsIssue: ReviewIssue | null = null;
  const link = cleared.then(async (may) => {
    if (!may) return null;
    if (!checkWords) passed = textReviewKey(carriedWords(read()));
    const checked = await press.checked(read, ({ notes = true, annotations = true, designNotes }) => liveMapLink((state, summary, meta) => {
      const worded = notes ? state : withoutNotes(state) ?? state;
      return mapSiteLinkOf(LEGAL.canonicalOrigin, annotations ? worded : { ...worded, annotations: undefined }, summary, meta);
    }, { designNotes }), (now) => {
      // A candidate being composed is not the player's text yet: the press waits for the commit.
      if (now.composing) return new Promise<boolean>((resolve) => { setTimeout(() => resolve(true), COMPOSING_POLL_MS); });
      const parts = carriedWords(now);
      const key = textReviewKey(parts);
      if (key === passed || !parts.length) return true;
      if (!checkWords) return Promise.resolve(false);
      // Words changed or stopped while their check ran are read and checked again.
      return checkWords(parts).then((answer) => {
        if (answer === null) { passed = key; return true; }
        if (answer === 'stopped' || textReviewKey(carriedWords(read())) !== key) return true;
        wordsIssue = answer;
        return false;
      });
    });
    verdict = checked.verdict;
    held = checked.held === true;
    return checked.made ?? null;
  });
  let landed: boolean | null;
  try {
    landed = await copyTextOnceReady(link.then((of) => of?.link ?? null));
  } catch (error) {
    console.error('[export] the map link could not be written', error);
    showToast(translate('toast.export_failed', { detail: error instanceof Error ? error.message : translate('error.unknown') }), 'error');
    return null;
  }
  if (landed === null) {
    // A window's check line says it of a held map; a press from outside one, as the notice's, says it here.
    if (verdict === 'blocked') { if (read().checked === undefined) showToast(translate('export.map_check.blocked'), 'warning'); }
    else if (verdict !== 'stopped' && !held && await cleared) showToast(translate('delivery.link_too_large'), 'info');
    return held ? wordsIssue : null;
  }
  const copied = (await link)?.designNotesOmitted
    ? placed('export.design_notes_link_omitted', 'export.design_notes_link_omitted_elsewhere')
    : placed('delivery.link_copied', 'delivery.link_copied_elsewhere');
  showToast(translate(landed ? copied : 'delivery.link_copy_failed'), landed ? 'info' : 'error');
  if (landed && verdict === 'unfinished') showToast(translate('export.map_check.unavailable'), 'warning');
  return null;
}

/** What the share picture and the map can do here in a download's place; null where downloads reach
 *  the player, or the edition has none. */
export function placeDeliveries(): { pictures: readonly PlacePictureDelivery[]; link: PlaceMapLink | null } | null {
  if (!placeHoldsFiles()) return null;
  const traits = placeTraits();
  return {
    pictures: placeCopiesPictures() ? [{
      id: 'copy', labelKey: 'delivery.copy_picture', tapKey: 'delivery.tap_to_copy', doneKey: 'delivery.picture_copied', volatile: true,
      send: (image) => Promise.resolve(copyTap(image)),
    }] : [],
    link: SUPPORTS_CLIPBOARD && traits.textCopy ? { labelKey: 'delivery.copy_link', share: copyMapLink, inPress: true } : null,
  };
}

/** The map as a link beside the export itself, where a download is started and the page cannot tell
 *  that it arrives: a second way out, and what a notice after a download there points to. */
export function placeSecondLink(): PlaceMapLink | null {
  return downloadsUntold() && SUPPORTS_CLIPBOARD && placeTraits().textCopy ? { labelKey: 'delivery.copy_link', share: copyMapLink, inPress: true } : null;
}

/** What the app says once a download was started: `done`, the flow's own words, where a download
 *  reaches the player; where the page cannot tell, only that it was started and what the player can do
 *  if no file arrived, which for what the map link carries (`map`) is that link; both in the words for
 *  a player who is in a browser already where the place is one. */
export function downloadedNotice(done: string, carried: 'map' | 'file' = 'map'): string {
  if (!downloadsUntold()) return done;
  return translate(carried === 'map'
    ? placed('delivery.download_started', 'delivery.download_started_elsewhere')
    : placed('delivery.download_started_file', 'delivery.download_started_file_elsewhere'));
}

/** After a download of a file the map's link does not carry, which its flow says nothing about, says
 *  the same where the page cannot tell that it arrives. */
export function noteDownloadStarted(carried: 'file'): void {
  if (downloadsUntold()) showToast(downloadedNotice('', carried), 'info');
}

/** Where a file cannot reach the player, says what they can do instead and answers true: the caller
 *  starts nothing, reports nothing exported and leaves the map's exported mark alone. */
export function fileHeldBack(): boolean {
  if (!placeHoldsFiles()) return false;
  showToast(translate('delivery.no_files'), 'info');
  return true;
}
