import { framerMotion } from '../../../design/motion';
import { setMapNotes, useAttribution } from './use-attribution';
import { useMapReview } from '../review/use-map-review';
import { useTextReview } from '../review/use-text-review';
import { MapReviewStatus } from '../review/MapReviewStatus';
import { useExportNotice } from '../review/ExportNotice';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { radii, font } from '../../../design/styles';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { Spinner } from '../../../primitives/marks/Spinner';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { WindowBody, WindowFooter } from '../../../primitives/window/Window';
import { useLocale, useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { provenanceSummaryOf } from '../../../../state/executor';
import { EXPORT_PRESETS, FALLBACK_MAP_ASPECT, RESOLUTION_WIDTHS, formatFooterDate, isImportable, type ExportOptions, type ResolutionKey } from '../../../../io/export/facts';
import { applyExportPreset } from '../../../../editor/review/edition-review';
import { SUPPORTS_DOWNLOADS } from '../../../../platform/build/edition';
import { ExportBadgeRow, ExportControls, ExportFooterField, ExportNotesFields, ExportPresetField, exportPiece, type PresetChoice } from './ExportControls';
import { morphScope, type MorphFirst } from '../../../primitives/morph';
import { MorphOnChange } from '../../../primitives/motion/MorphOnChange';
import { useExcelMapExport } from './ExcelMapExport';
import { ExportPreview } from './ExportPreview';
import { footerTokenValues } from '../../../../editor/export/preview';
import type { HostMark } from '../../../../io/export/run/brand';
import {
  exportReviewParts, openingExportOptions, previewWords, rememberExportOptions, withWords,
} from '../../../../editor/export/image-export';
import { createImageRun } from '../../../../editor/export/image-run';
import { preparedExportRevision, subscribePreparedExport } from '../../../../editor/export/prepared';
import { exportUnavailable, exportWords, type ExportStanding } from '../../../../editor/export/availability';
import { LEGAL } from '../../../../legal/config';
import { useShareCode } from './use-share-code';
import { ShareRangeFields } from './ShareRangeFields';
import { pictureRange } from '../../../../editor/export/picture-range';
import { Expand } from '../../../primitives/controls/Expand';
import { REVIEW_FIELD_LABEL } from '../review/review-fields';
import { VEIL } from '../../../design/tokens';
import { useSettledValue } from '../../../primitives/motion/use-settled-value';
import { STACKED_PREVIEW_HEIGHT, useWindowColumns } from '../use-window-columns';
import { useLayoutShape } from '../../../design/input-mode';

/** Illustrative dims for the footer editor's reference menu (the real footer is resolved at paint
 *  time from the actual composition). */
function footerDimsSample(res: ExportOptions['resolution']): string {
  if (res === 'original') return 'native';
  const w = RESOLUTION_WIDTHS[res];
  return `${w}×${Math.round(w / FALLBACK_MAP_ASPECT)}`;
}

/** Sends a readied picture from the player's next tap on `button`, inside that tap's own listener. */
type DeliveryTap = (button: HTMLElement, signal: AbortSignal) => Promise<void>;

interface ImageDelivery {
  id: string;
  label: string;
  available: boolean;
  /** Sends the picture, or readies it and hands back the tap that sends it. */
  send: (image: Blob) => Promise<DeliveryTap | void>;
}

/** A link that opens the map, which the host shares without a picture. */
interface MapLinkAction {
  label: string;
  share: () => Promise<void>;
}

/** The QR the deployment's host makes for the picture's footer at a size. */
type FooterMark = (resolution: ResolutionKey) => Promise<HostMark | null>;

/** The share-picture controls on their own, so the "save and share" window can carry them as one
 *  of its sections. Everything expensive here is gated on `open` — the provenance summary,
 *  the share-code build, the preview's captures — so a mounted-but-hidden section costs nothing.
 *  `entered` is the host shell's `useModalEntered` answer: the picture waits for the card to settle. */
export function ExportPanel(
  { open, entered, onDone, deliveries, link, mark, artStyle, excelTerrain = false }: {
    open: boolean; entered: boolean; onDone: () => void; deliveries?: readonly ImageDelivery[];
    link?: MapLinkAction; mark?: FooterMark;
    /** The controls' Art style group (`ExportControls`). */
    artStyle?: ReactNode;
    /** Offers the terrain map beside the picture's presets, in an edition that writes files. */
    excelTerrain?: boolean;
  },
) {
  const t = useT();
  const offersTerrain = excelTerrain && SUPPORTS_DOWNLOADS;
  const [excelSelected, setExcelSelected] = useState(false);
  const excelActive = offersTerrain && excelSelected;
  const pictureOpen = open && !excelActive;
  // Gated on `open`: this selector runs on every store update, and the provenance
  // summary re-derives a full cell-taint scan per edit — a closed, always-mounted
  // modal must cost nothing while the user paints.
  const summary = useEditorStore((s) => (open ? provenanceSummaryOf(s) : undefined));
  const gridState = useEditorStore((s) => s.gridState);
  const shareRange = useEditorStore((s) => s.shareRange);
  // Where the tab offers the terrain map, its range is the pictures' too: a picture of a range shows,
  // words and all, the map holding only that range, and its code carries that map.
  // Asked at every render: the map's content changes in place, and `pictureRange` keeps one range per content.
  const ranged = offersTerrain && open && gridState ? pictureRange(gridState, shareRange) : null;
  const range = ranged?.kind === 'range' ? ranged.range : null;
  const rangeInvalid = !excelActive && ranged?.kind === 'invalid';
  const pictureState = excelActive ? gridState : range?.map ?? gridState;
  const pictureSummary = (excelActive ? null : range?.summary) ?? summary ?? null;
  const locale = useLocale();
  // The window opens the way it was left: every choice but the map's own words is remembered.
  const [remembered, setOptions] = useState<ExportOptions>(openingExportOptions);
  // Choices prepared outside the window while this panel stands are read again as they arrive.
  const prepared = useSyncExternalStore(subscribePreparedExport, preparedExportRevision);
  const [shownPrepared, setShownPrepared] = useState(prepared);
  if (prepared !== shownPrepared) {
    setShownPrepared(prepared);
    setOptions(openingExportOptions());
  }
  // The title and description are the map's own notes, shared with the JSON export and the share code.
  const attribution = useAttribution(open);
  const notes = attribution.notes;
  const notesKey = JSON.stringify(notes);
  const settledNotes = useSettledValue(notes);
  // The choices with the map's words, for the words' check and the footer. The export takes the
  // choices alone and reads the words from the map; the preview takes the words once approved.
  const options = useMemo<ExportOptions>(() => withWords(remembered, settledNotes), [remembered, settledNotes]);
  // The export's run, what it was held for and its delivery (`editor/export/image-run.ts`).
  const [run] = useState(() => createImageRun<ImageDelivery>());
  const { exporting, progress: exportProgress, reviewing, issue: reviewIssue, tooLarge, tap, sharingLink } = useSyncExternalStore(run.subscribe, run.snapshot);
  const waiting = exporting && !tap;
  const notice = useExportNotice(open, options, gridState);

  // The entrance comes first. The preview's capture, its paint and the share-code encode are all
  // synchronous main-thread work that would land inside the card's opening spring and stall it, so
  // the picture starts once the host's shell reports the card has entered (at once under reduced motion).
  const settled = pictureOpen && entered;
  const mapReview = useMapReview(pictureOpen, settled, true);
  // The run hears what it stands on at every render and stops when it moved.
  useEffect(() => { run.watch({ open, options, map: gridState, revision: mapReview.revision }); });
  useEffect(() => () => run.release(), [run]);
  const ready = open && settled && mapReview.previewReady;

  const [composing, setComposing] = useState(false);
  useEffect(() => { if (!open) setComposing(false); }, [open]);
  const footerValues = open && pictureState ? footerTokenValues(pictureState, options, locale, pictureSummary) : {};
  const reviewParts = exportReviewParts(options, footerValues);
  const textReview = useTextReview(open, reviewParts, composing);
  const issue = reviewIssue ?? textReview.issue;
  // The picture's words are checked as it exports; without them, nothing of the words holds it.
  const standing: ExportStanding = {
    exporting, composing, map: { pending: mapReview.pending, blocked: mapReview.result?.status === 'blocked' },
    words: exportWords(issue, textReview.allowed),
  };
  const textlessExportDisabled = attribution.locked || rangeInvalid || exportUnavailable({ ...standing, composing: false, words: 'approved' }, true);
  const exportDisabled = rangeInvalid || exportUnavailable(standing, true);

  // The player's own preview shows words the check approved or that wait for the check the export runs;
  // a Lite build without the check uses the manual export acknowledgement.
  const shownWords = previewWords(settledNotes, textReview.ready, composing);
  const previewFooter = useSettledValue({ ...footerValues, title: shownWords?.title ?? '' });
  const { showBadge, footer, footerTemplate } = options;
  const excelPicture = useMemo(() => ({ options: { showBadge, footer, footerTemplate }, footerValues: previewFooter, summary: summary ?? null }),
    [showBadge, footer, footerTemplate, previewFooter, summary]);
  const excel = useExcelMapExport(gridState, open && excelActive, {
    words: settledNotes, shownWords, picture: excelPicture, site: LEGAL.canonicalOrigin,
    checkText: (parts) => textReview.check(parts), confirmNotice: notice.request, onHeld: run.hold,
  });
  useEffect(() => { rememberExportOptions(remembered); }, [remembered]);

  // The real share-code band, built async + debounced — never on the open animation frame and
  // never per keystroke, because a synchronous build is heavy enough to freeze the modal's
  // entrance. While it builds, the preview keeps its last picture (or its loading state when
  // there is none yet — no placeholder band).
  const code = useShareCode(ready, pictureState ?? null, {
    summary: pictureSummary, importable: isImportable(options), resolution: options.resolution, notesKey,
  });
  const codeAsset = code.asset;
  const codeIssue = code.issue;

  // The host's footer QR, made once the picture starts and again for each size.
  const [previewMark, setPreviewMark] = useState<HostMark | null>(null);
  useEffect(() => {
    let live = true;
    if (ready && mark) void mark(options.resolution).then((made) => { if (live) setPreviewMark(made); });
    return () => { live = false; };
  }, [ready, mark, options.resolution]);

  function handleExport(withoutText = false, delivery?: ImageDelivery, resolution?: ResolutionKey) {
    if (delivery && !delivery.available) return;
    if (withoutText ? textlessExportDisabled : exportDisabled) return;
    void run.start(
      {
        options: resolution ? { ...remembered, resolution } : remembered, withoutText, previewCode: codeAsset, ranged: offersTerrain,
        site: LEGAL.canonicalOrigin, ...(mark ? { mark } : {}), ...(delivery ? { delivery } : {}),
      },
      {
        checkMap: mapReview.check, checkText: textReview.check, cancelText: textReview.cancel,
        confirmNotice: (carriesCode) => notice.request(carriesCode), done: onDone,
      },
    );
  }

  // Current footer token values for the footer editor's reference menu (date/dims are illustrative).
  const footerSamples = open && pictureState ? {
    ...footerTokenValues(pictureState, options, locale, pictureSummary), date: formatFooterDate(), dims: footerDimsSample(options.resolution),
  } : {};

  const activeProgress = textReview.progress !== undefined || reviewing;
  const [columns, bodyRef] = useWindowColumns();
  // Switching between the picture and the terrain map morphs the panel (`primitives/morph:morphScope`).
  const [morph] = useState(() => morphScope());
  const panel = useRef<HTMLDivElement | null>(null);
  const panelRef = useCallback((el: HTMLDivElement | null) => { panel.current = el; bodyRef(el); }, [bodyRef]);
  const presetField = offersTerrain ? (
    <ExportPresetField<PresetChoice> value={excelActive ? 'terrain' : options.preset} offers={[...EXPORT_PRESETS, 'terrain']}
      onChange={(preset) => {
        setExcelSelected(preset === 'terrain');
        if (preset !== 'terrain') setOptions(applyExportPreset(remembered, preset));
      }} />
  ) : undefined;

  const notesFields = {
    notes, setNotes: setMapNotes, titleLocked: attribution.titleLocked, descriptionLocked: attribution.descriptionLocked,
    checkingFields: textReview.pending && !exporting ? reviewParts.map((part) => part.field) : [],
    refusedFields: issue && typeof issue === 'object' ? issue.fields : [], reviewLabel: t('export.review.checking'),
  };
  // The Preset group stands above both outputs' settings, one control the whole time, so its plate
  // slides between them while the window morphs the settings under it.
  const pictureControls = (
    <ExportControls key="picture" artStyle={artStyle} options={options} setOptions={setOptions} {...notesFields}
      summary={pictureSummary} footerSamples={footerSamples} presetField={offersTerrain ? null : undefined}
      rangeField={offersTerrain ? <ShareRangeFields invalid={rangeInvalid} disabled={exporting} /> : undefined} />
  );
  const controls = offersTerrain ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {presetField}
      {excelActive ? (
        <div key="terrain" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <ExportNotesFields {...notesFields} />
          {excel.controls}
          <ExportBadgeRow summary={pictureSummary} on={options.showBadge} onChange={(on) => setOptions((o) => ({ ...o, showBadge: on }))} />
          <ExportFooterField options={options} setOptions={(change) => setOptions((o) => ({ ...o, ...change }))} samples={footerSamples}
            checking={notesFields.checkingFields.includes('footer')} refused={notesFields.refusedFields.includes('footer')} reviewLabel={notesFields.reviewLabel} />
        </div>
      ) : pictureControls}
    </div>
  ) : pictureControls;
  const composition = { onCompositionStartCapture: () => setComposing(true), onCompositionEndCapture: () => setComposing(false) };
  const settings = columns === 2
    ? <WindowBody {...composition}>{controls}</WindowBody>
    : <div {...composition}>{controls}</div>;

  const findings = (
    <>
      {!mapReview.pending && <MapReviewStatus result={mapReview.result} pending={false} onRetry={mapReview.retry} />}
      {/* Keep hover and focus inside the collapsing clip without narrowing the controls. */}
      <div style={{ margin: '0 -12px' }}>
        <Expand open={!!issue || textReview.paused}>
          <div role={issue ? "alert" : undefined} style={{ padding: 12, color: skin.ink, ...roleFont('note'), lineHeight: 1.5 }}>
            {issue === 'unavailable' ? t('export.review.unavailable') : issue === 'too-long' ? t('export.review.too_long') : issue ? t('export.review.content', { fields: issue.fields.map((field) => t(REVIEW_FIELD_LABEL[field])).join(', ') }) : ''}
            {(textReview.paused || issue === 'unavailable') && <ActionButton appearance="secondary" style={{ marginTop: 8, width: '100%' }} onClick={() => { run.hold(null); textReview.retry(); }}>{t('export.review.retry')}</ActionButton>}
            {issue && !attribution.locked && <ActionButton appearance="secondary" disabled={textlessExportDisabled} style={{ marginTop: 8, width: '100%' }} onClick={() => handleExport(true)}>{t('export.review.without_text')}</ActionButton>}
          </div>
        </Expand>
        <Expand open={!!tooLarge}>
          <div role={tooLarge ? 'alert' : undefined} style={{ padding: 12, color: skin.ink, ...roleFont('note'), lineHeight: 1.5 }}>
            {tooLarge?.fits ? t('export.too_large_fits', { size: t(`export.res_${tooLarge.fits}`) })
              : tooLarge ? t('export.too_large') : ''}
            {tooLarge?.fits && <ActionButton appearance="secondary" disabled={exportDisabled} style={{ marginTop: 8, width: '100%' }}
              onClick={() => {
                const { fits, delivery } = tooLarge;
                if (!fits) return;
                setOptions((o) => ({ ...o, resolution: fits }));
                handleExport(false, delivery, fits);
              }}>
              {t('export.save_at', { size: t(`export.res_${tooLarge.fits}`) })}
            </ActionButton>}
          </div>
        </Expand>
      </div>
    </>
  );

  const upright = useLayoutShape() === 'portrait';
  // Armed on whichever button stands for the readied picture, and again for each picture readied.
  const tapButton = useCallback((button: HTMLButtonElement | null) => { if (button && tap) run.armTap(button); }, [run, tap]);
  // A host's deliveries stand one under another, and like any footer join the settings' end where the
  // window is too short to keep them apart.
  // Upright, the workbook's three buttons stand one under another at one height, the workbook first.
  // Cancel travels between footers that give it one shape; a stacked footer stands it at full width,
  // so between a stacked and an inline footer the two cross over instead.
  const cancelPiece = (excelActive ? upright : !!deliveries) ? 'cancel-stacked' : 'cancel';
  const cancel = <ActionButton appearance="secondary" {...exportPiece(cancelPiece)} onClick={onDone}>{t('export.btn_cancel')}</ActionButton>;
  const actions = excelActive ? (
    <WindowFooter stack={upright} style={{ marginTop: 14, flex: 'none', flexWrap: 'wrap' }}
      cancel={cancel}
      primary={upright ? <>{excel.primary}{excel.secondary}</> : <>{excel.secondary}{excel.primary}</>}
    />
  ) : deliveries ? (
    <WindowFooter stack style={{ marginTop: 14, flex: 'none' }}
      cancel={cancel}
      primary={<>
      {deliveries.map((delivery) => tap?.id === delivery.id
        ? <ActionButton key={`${delivery.id}-tap`} ref={tapButton} appearance="primary" {...exportPiece(`delivery-${delivery.id}`)}>{t('export.tap_to_save')}</ActionButton>
        : <ActionButton key={delivery.id} appearance="primary" {...exportPiece(`delivery-${delivery.id}`)} onClick={() => handleExport(false, delivery)} disabled={exportDisabled || !delivery.available || !!tap} aria-busy={waiting}>{delivery.label}</ActionButton>)}
      {link && <ActionButton appearance="primary" {...exportPiece('link')} disabled={exporting || sharingLink} busy={sharingLink}
        onClick={() => run.shareLink(options, link.share, textReview.check)}>{link.label}</ActionButton>}
      </>}
    />
  ) : (
    <WindowFooter style={{ marginTop: 14, flex: 'none' }}
      cancel={cancel}
      primary={<ActionButton appearance="primary" {...exportPiece('picture')} onClick={() => handleExport()} disabled={exportDisabled} busy={exporting}>{t('export.btn_export')}</ActionButton>}
    />
  );

  const preview = (
    <div key="preview" data-testid="export-preview" style={{ minHeight: 0, display: 'flex', flexDirection: 'column', ...(columns === 1 ? { flex: 'none', height: STACKED_PREVIEW_HEIGHT, marginBottom: 14 } : null) }}>
      {/* Each output's preview is its own piece, so the window's morph crosses one over the other. */}
      <div key={excelActive ? 'terrain' : 'picture'} {...exportPiece(excelActive ? 'preview-terrain' : 'preview-picture')}
        style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {excelActive ? excel.preview : <ExportPreview
        key={mapReview.revision} open={ready} preparing={open && mapReview.previewReady} checkingMap={mapReview.pending}
        options={remembered} words={shownWords} summary={pictureSummary} codeImg={codeAsset?.canvas ?? null} codePending={code.pending}
        codeIssue={codeIssue} footerTokens={previewFooter} mark={mark ? previewMark : null} range={range}
      />}
      </div>
    </div>
  );

  const form = (
    <div key="form" style={{ display: 'flex', flexDirection: 'column', ...(columns === 2 ? { minHeight: 0 } : { flex: 'none' }) }}>
      {settings}{findings}{columns === 2 && actions}
    </div>
  );

  // The panel's own width, which its column count does not change, decides that count.
  return (
    <MorphOnChange<MorphFirst> change={excelActive} measure={() => (panel.current ? morph.measure(panel.current) : null)}
      play={(first) => { morph.play(first, 'export.output.morph'); }} stop={() => morph.stop()}>
    <div ref={panelRef} data-testid="export-panel" data-columns={columns} style={{ position: 'relative', display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice.notice}
      {/* Loading overlay — covers the panel while the (partly synchronous) export runs, so the
          modal reads as busy instead of frozen. */}
      <AnimatePresence>
        {waiting && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={framerMotion('control.detail')}
            style={{ position: 'absolute', inset: 0, zIndex: 1, background: VEIL, backdropFilter: 'blur(2px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, borderRadius: radii.lg }}
         >
            <Spinner />
            <div role="status" style={{ fontFamily: font.family, ...roleFont('label'), color: skin.ink }}>{activeProgress ? t('export.review.checking') : exportProgress !== null ? t('export.progress', { percent: Math.round(exportProgress * 100) }) : t('export.exporting')}</div>
            <ActionButton appearance="secondary" autoFocus onClick={run.cancel}>{t('export.review.cancel')}</ActionButton>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Two columns: the settings scroll above the buttons and the preview spans the column's
          full height. One column: the preview stands above the settings in the window's body and the
          buttons stay at the window's foot, so the window never scrolls as a whole. */}
      {columns === 2 ? (
        <div {...(waiting ? { inert: '' } : {})} style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 24, flex: '1 1 auto', minHeight: 0 }}>
          {form}{preview}
        </div>
      ) : (
        <WindowBody {...(waiting ? { inert: '' } : {})} contentStyle={{ display: 'flex', flexDirection: 'column' }}>
          {preview}{form}
        </WindowBody>
      )}
      {columns === 1 && <div {...(waiting ? { inert: '' } : {})} style={{ display: 'flex', flexDirection: 'column', flex: 'none' }}>{actions}</div>}
    </div>
    </MorphOnChange>
  );
}
