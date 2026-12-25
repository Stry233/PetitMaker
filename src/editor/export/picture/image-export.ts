/**
 * The share picture's export from the live map: the map check, the text check of the picture's own
 * words, the composition and its PNG, the responsibility notice, and the download or delivery. The
 * window's run (`image-run.ts`) keeps the busy state and the paint before heavy work, and the window
 * passes the checks and the notice in, since their state is shared with its preview.
 */
import { runImageExport } from '../../../io/export/run/run-image-export';
import { prepareOwnImageReceipt } from '../../../io/storage/own-image-receipts';
import { formatFooterDate } from '../../../io/export/footer-template';
import { deviceCanvasLimits } from '../../../io/export/large/canvas-limits';
import { downloadBlob } from '../../../io/export/download';
import { mapFileName } from '../map-file-name';
import { exportText } from '../../../io/export/review-text';
import { RESOLUTION_KEYS, type ExportOptions, type PictureChoices, type ResolutionKey } from '../../../io/export/types';
import { RESOLUTION_WIDTHS } from '../../../io/export/layout/compose';
import { pngSize } from '../../../io/share';
import { SUPPORTS_PICTURE_DOWNLOAD } from '../../../platform/build/edition';
import { DeliveryLimitError } from '../../../platform/host/delivery-limit';
import { showToast } from '../../../platform/channels/toast-bus';
import type { I18nKey } from '../../../i18n/keys';
import { fileHeldBack, type MapLinkChoices } from '../delivery/place-delivery';
import { tellMapDownload } from '../delivery/map-download-notice';
import { translate } from '../../../i18n/context';
import { protectedImageNotes } from '../../../state/map/notes-attribution';
import { useEditorStore } from '../../../state/store';
import { host } from '../../host/host';
import { automaticExportReview, automaticTextReview } from '../../review/edition-review';
import { heldWords, wordsAnswer } from '../../review/held-words';
import type { MapReview } from '../../review/map-review';
import type { ReviewIssue, ReviewResult, TextPart } from '../../review/text-review';
import { shownPlanetName } from '../../planet/planet-names';
import type { MapNotes } from '../../../core/model/types';
import type { DesignNotes } from '../../../core/model/design-notes';
import { designNotesParts } from '../design-notes';
import { brandInfo, loadBrandLockup, type HostMark } from '../../../io/export/run/brand';
import { pictureOptions } from '../../../io/export/picture-words';
import { footerTokenValues, selectedStylizedBase } from './preview';
import { codeFailureToast, renderShareCodeAsset, shareCodeIssueKey, shareCodeKey, type ShareCodeAsset } from './share-code';
import { pictureRange } from './picture-range';
import type { ShareRange } from '../../../state/slices/shell';

export { openingExportOptions, rememberExportOptions } from '../../../io/export/options-store';
export { withWords } from '../../../io/export/picture-words';

/** The texts the check must approve before `options` reach a preview or an export: the title, the
 *  description and the footer as resolved from `footer`. */
export function exportReviewParts(options: ExportOptions, footer: Record<string, string>): TextPart[] {
  return exportText(options, { ...footer, date: formatFooterDate(), dims: '0×0' });
}

/** A way a link to the live map leaves. One that starts `inPress` is called in the press that asked,
 *  with the pending answer of the words' check, and lets nothing go where that answer is no, and with
 *  the check itself, which it asks of words that changed after that answer; any other is called once
 *  the words passed. Either carries the design notes its choices name where they fit. */
export interface MapLinkShare {
  share: (
    cleared?: Promise<boolean>, choices?: MapLinkChoices | (() => MapLinkChoices),
    checkWords?: (parts: TextPart[]) => Promise<ReviewIssue | null | 'stopped'>,
  ) => Promise<ReviewIssue | null | void>;
  inPress?: boolean;
}

/** Shares a link to the live map through `link` once the words the link carries, the map's title and
 *  description and the design notes it is to carry, passed the check the export runs on them;
 *  `standing` tells, as the press reads it, whether those words are being composed and the window's
 *  map check of the link's pictures. */
export async function shareMapLink(
  options: ExportOptions, link: MapLinkShare, checkText: (parts: TextPart[]) => Promise<ReviewResult>,
  standing: () => Pick<MapLinkChoices, 'composing' | 'checked'> = () => ({}), designNotes?: DesignNotes | null,
): Promise<{ status: 'held'; issue: ReviewIssue } | { status: 'done' }> {
  const extras = designNotes ? { designNotes } : {};
  const held = heldWords([...exportText({ ...options, footer: false }, {}), ...designNotesParts(designNotes)], checkText);
  // Words typed after the first check and refused hold the link as the first would.
  const late = link.inPress
    ? await link.share(held.then((issue) => issue === null), () => ({ ...standing(), ...extras }), (parts) => wordsAnswer(parts, checkText))
    : null;
  const issue = await held ?? late ?? null;
  if (issue) return { status: 'held', issue };
  if (!link.inPress) await link.share(undefined, extras);
  return { status: 'done' };
}

/** The words a preview may paint: `notes` once their text is approved, or ready to go to the check
 *  the export runs (or where this edition leaves the check to the export notice), else none. */
export function previewWords(notes: MapNotes, approved: boolean, composing: boolean): MapNotes | null {
  return (!automaticTextReview && !composing) || approved ? notes : null;
}

interface ImageExportRequest {
  /** The picture's choices; its title and description are read from the map (`pictureOptions`). */
  options: PictureChoices;
  /** Export without the title, description and footer text. */
  withoutText: boolean;
  /** The band the preview built, reused when its width and payload inputs match the slot and the
   *  words are not left out; a band built for the export carries the same timestamp, or its own
   *  where no preview stood. */
  previewCode: ShareCodeAsset | null;
  /** The deployment's canonical origin for the maker's band. */
  site: string;
  /** Whether the window offers the share range, so the picture is of the range it names. */
  ranged?: boolean;
  /** A range named by its caller in place of the window's; a part whose labels name none stops the export. */
  range?: ShareRange;
  /** The QR the deployment's host makes for the band at a size, in place of the site's. */
  mark?: (resolution: ResolutionKey) => Promise<HostMark | null>;
  /** The sharer's own design notes the picture's code carries, where the window's switch is on. */
  designNotes?: DesignNotes | null;
}

interface ImageExportHooks {
  signal: AbortSignal;
  /** The map check; it runs first where the edition checks automatically. */
  checkMap: () => Promise<MapReview>;
  /** The text check of the picture's own words. */
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  /** Called once the map check passed; resolves after the window painted its busy state. */
  begin: () => Promise<void>;
  /** Whether the text check is running on the export's words. */
  reviewing: (checking: boolean) => void;
  /** How far a tiled export has come, or null while it is not tiled. */
  progress: (fraction: number | null) => void;
  /** The responsibility notice; resolves whether it was confirmed. */
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
  /** Sends the picture somewhere other than a download. */
  deliver?: (image: Blob) => Promise<void>;
  /** What the app says once `deliver` sent the picture, where that is not an export to a file. */
  deliveredKey?: I18nKey;
  /** What `deliver` hands over can still be lost (a clipboard), so the map is not marked exported. */
  volatile?: boolean;
}

type ImageExportOutcome =
  /** Aborted, refused by the map check, declined at the notice, or nothing to export. */
  | { status: 'stopped' }
  /** The text check refused the words or could not run. */
  | { status: 'held'; issue: ReviewIssue }
  | { status: 'failed' }
  /** The picture passed the limit of the container it was sent to and was not sent; `fits` is the
   *  largest smaller size expected to pass, null where none is. */
  | { status: 'too-large'; fits: ResolutionKey | null }
  | { status: 'done' };

/** The share of a limit a re-sized picture is planned to fill: compression varies with the content. */
const FIT_HEADROOM = 0.85;

/** The largest size below `current` a picture should fit `limit` at, when at `width` px it ran to
 *  `length`: the encoded length follows the picture's area. */
function sizeThatFits(current: ResolutionKey, width: number, length: number, limit: number): ResolutionKey | null {
  const smaller = RESOLUTION_KEYS.slice(0, RESOLUTION_KEYS.indexOf(current)).filter((key) => RESOLUTION_WIDTHS[key] < width);
  return smaller.reverse().find((key) => length * (RESOLUTION_WIDTHS[key] / width) ** 2 <= limit * FIT_HEADROOM) ?? null;
}

/** Exports the share picture of the live map, or of the range Save and share names (`picture-range.ts`),
 *  raising the result's notices. */
export async function exportImage(request: ImageExportRequest, hooks: ImageExportHooks): Promise<ImageExportOutcome> {
  const { signal } = hooks;
  if (automaticExportReview) {
    const mapResult = await hooks.checkMap().catch(() => null);
    if (!mapResult || mapResult.status === 'blocked' || signal.aborted) return { status: 'stopped' };
  }
  await hooks.begin();
  try {
    if (signal.aborted) return { status: 'stopped' };
    const store = useEditorStore.getState();
    const executor = store.commandExecutor;
    const live = store.gridState;
    if (!executor || !live) return { status: 'stopped' };
    const named = request.range ?? (request.ranged ? store.shareRange : null);
    const ranged = named ? pictureRange(live, named) : { kind: 'whole' as const };
    if (ranged.kind === 'invalid') return { status: 'stopped' };
    // A range's picture, its words and its share code are all of the map holding only the range.
    const state = ranged.kind === 'range' ? ranged.range.map : live;
    if (request.withoutText && protectedImageNotes(state)) return { status: 'stopped' };
    const options = pictureOptions(state, request.options, request.withoutText ? null : undefined);
    // Words left off the picture never travel in its code either; the preview's band carries them.
    const coded = request.withoutText ? { ...state, notes: undefined } : state;
    const designNotes = request.withoutText ? null : request.designNotes ?? null;

    const now = Date.now();
    // What this device's canvas can actually allocate: a composition past it is a blank image,
    // not a large one. Desktop's own ceiling is what the probe confirms there.
    const limits = deviceCanvasLimits();
    const summary = (ranged.kind === 'range' ? ranged.range.summary : null) ?? executor.getProvenanceSummary();
    const footerTokens = footerTokenValues(state, options, store.locale, summary);
    const issue = await heldWords([...exportReviewParts(options, footerTokens), ...designNotesParts(designNotes)], hooks.checkText, hooks.reviewing);
    if (signal.aborted) return { status: 'stopped' };
    if (issue) return { status: 'held', issue };

    const lockup = await loadBrandLockup(store.locale);
    const mark = request.mark ? await request.mark(options.resolution) : null;
    const shownName = shownPlanetName(state.template, store.locale);
    const previewCode = request.withoutText ? null : request.previewCode;
    const createdAt = previewCode?.createdAt ?? new Date().toISOString();
    const result = await runImageExport(host, {
      state, summary, options, limits, range: ranged.kind === 'range' ? ranged.range.cells : null,
      stylized: selectedStylizedBase(translate('export.ai_tag')),
      shots: useEditorStore.getState().export3dShots,
      footerTokens,
      brand: brandInfo(store.locale, options, lockup, mark ?? request.site),
      translate,
      shareCode: async (width, page) => {
        // The preview's band serves only where it was planned for this very page.
        if (previewCode && previewCode.canvas.width === width && previewCode.builtKey === shareCodeKey(width, createdAt, shownName, page, designNotes)) {
          return { canvas: previewCode.canvas, notice: previewCode.notices[0] ?? null };
        }
        const asset = await renderShareCodeAsset(coded, summary, { createdAt, designNotes }, width, page);
        return asset ? { canvas: asset.canvas, notice: asset.notices[0] ?? null } : null;
      },
    }, signal, hooks.progress);
    if (!result) return { status: 'stopped' };
    if (result.status === 'code-failed') {
      showToast(translate(codeFailureToast(shareCodeIssueKey(state, result.error))), 'error');
      return { status: 'failed' };
    }
    if (result.status !== 'done') {
      showToast(translate(result.status === 'bad-image' ? 'toast.export_image_unusable' : 'toast.export_image_failed'), 'error');
      return { status: 'failed' };
    }
    const { blob } = result;

    const rememberOwnImage = result.carriesCode ? await prepareOwnImageReceipt(coded) : () => {};
    if (signal.aborted) return { status: 'stopped' };
    // The final composition determines whether the image carries PetitGlyph.
    if (!await hooks.confirmNotice(result.carriesCode) || signal.aborted) return { status: 'stopped' };
    try {
      if (hooks.deliver) await hooks.deliver(blob);
      else if (!SUPPORTS_PICTURE_DOWNLOAD) throw new Error('Image delivery unavailable');
      // No download started: the place refuses them, and the player was told what works there.
      else if (fileHeldBack()) return { status: 'failed' };
      else downloadBlob(blob, mapFileName(live, { kind: 'picture', ...(named && ranged.kind === 'range' ? { range: named } : {}) }, store.locale, now));
    } catch (error) {
      if (!(error instanceof DeliveryLimitError) || signal.aborted) throw error;
      const width = (await pngSize(blob))?.width ?? RESOLUTION_WIDTHS[options.resolution === 'original' ? 'high' : options.resolution];
      return { status: 'too-large', fits: sizeThatFits(options.resolution, width, error.length, error.limit) };
    }
    if (signal.aborted) return { status: 'stopped' };
    rememberOwnImage();
    // This map has now left the browser; a range is not all of it, and a clipboard may lose what it took.
    if (ranged.kind === 'whole' && !hooks.volatile) useEditorStore.getState().markExported();
    if (result.codeTooSmall) showToast(translate('export.code_too_small'), 'info');
    const done = translate(hooks.deliveredKey ?? result.codeNotice ?? (result.carriesCode ? 'toast.exported_embedded' : 'toast.exported_image'));
    if (hooks.deliver) showToast(done, 'info');
    else tellMapDownload(done);
    return { status: 'done' };
  } catch (e) {
    if (signal.aborted) return { status: 'stopped' };
    console.error('[export] export failed', e);
    showToast(translate('toast.export_image_failed'), 'error');
    return { status: 'failed' };
  }
}
