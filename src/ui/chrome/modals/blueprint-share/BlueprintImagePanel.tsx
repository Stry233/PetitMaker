/*
 * The blueprint share window's Image: the Share or Plain Image choice and the parts the image may
 * show, remembered between visits; every image of the set previewed on the share picture's plate, a
 * press enlarging one; and one Export saving them all, as one PNG or one zip.
 */
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useLocale, useT } from '../../../../i18n/context';
import {
  openingBlueprintImageOptions, rememberBlueprintImageOptions, setShortfall, sharedImages, type BlueprintScope, type BlueprintShareSet,
} from '../../../../editor/export/blueprint-image-export';
import { createBlueprintShare } from '../../../../editor/export/blueprint-share-session';
import { blueprintLibraryVersion, blueprintsGoingOut, watchBlueprintLibrary } from '../../../../editor/editing/blueprint';
import type { ReviewIssue } from '../../../../editor/review/text-review';
import { BLUEPRINT_PREVIEWS, BLUEPRINTS_PER_IMAGE, EXPORT_PRESETS, isImportable } from '../../../../io/export/facts';
import type { BlueprintImageOptions } from '../../../../io/export/types';
import { LEGAL } from '../../../../legal/config';
import { useEditorStore } from '../../../../state/store';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { Expand } from '../../../primitives/controls/Expand';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { Spinner } from '../../../primitives/marks/Spinner';
import { Switch } from '../../../primitives/controls/Switch';
import { usePanZoom } from '../../../primitives/media/use-pan-zoom';
import { useVersioned } from '../../../primitives/render/use-versioned';
import { PanZoomResetHint } from '../../../primitives/media/pan-zoom-stage';
import { WindowBack, WindowBody, WindowFooter } from '../../../primitives/window/Window';
import { WarnLine } from '../../../primitives/marks/WarnLine';
import { radii, font } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { skin } from '../../../design/window-skin';
import { useTransition } from '../../../design/motion/use-motion';
import { WRAPS_EXPORT_OPTION_LABELS } from '../../../../platform/build/edition';
import { Label, Row, capStyle, footerCautions } from '../export/ExportControls';
import { useExportNotice } from '../review/ExportNotice';
import { useTextReview } from '../review/use-text-review';
import { REVIEW_FIELD_LABEL } from '../review/review-fields';
import { STACKED_PREVIEW_HEIGHT, useWindowColumns } from '../use-window-columns';

type Which = BlueprintScope;

/** The parts the image may show, each a switch, in the window's order. */
const PARTS = [
  ['anonymous', 'blueprint.share_opt_anonymous'], ['items', 'blueprint.share_opt_items'],
  ['ruler', 'blueprint.share_opt_ruler'], ['footer', 'export.opt_footer'],
] as const satisfies readonly (readonly [Exclude<keyof BlueprintImageOptions, 'preset' | 'perImage' | 'previews'>, string])[];

/** How long a press runs on the loading dots before its ring shows how far it stands, in ms. */
const RING_AFTER_MS = 400;

/** Each image's PNG as an address the page can show, made per set and let go with it. */
function useImageUrls(set: BlueprintShareSet | null): readonly string[] {
  const [urls, setUrls] = useState<readonly string[]>([]);
  useEffect(() => {
    const made = set ? set.images.map((image) => URL.createObjectURL(image.blob)) : [];
    setUrls(made);
    return () => { for (const url of made) URL.revokeObjectURL(url); };
  }, [set]);
  return urls;
}

/** The counts a share may put on one image, as the control offers them. */
const PER_IMAGE = Array.from({ length: BLUEPRINTS_PER_IMAGE }, (_, i) => String(i + 1));

/** What the composed set leaves out or cannot carry, once each (FILE-24). */
function setFindings(set: BlueprintShareSet | null, options: BlueprintImageOptions, t: ReturnType<typeof useT>): string[] {
  if (!set || !isImportable(options)) return [];
  const out: string[] = [];
  if (set.images.some((image) => !image.carriesCode)) out.push(t('blueprint.share_no_code'));
  const omitted = set.images.reduce((n, image) => n + image.omitted, 0);
  if (omitted > 0) out.push(t('blueprint.share_omitted', { objects: t('units.objects', { n: omitted }) }));
  return out;
}

function issueText(issue: ReviewIssue | 'blocked', t: ReturnType<typeof useT>): string {
  if (issue === 'blocked') return t('blueprint.share_blocked');
  if (issue === 'unavailable') return t('export.review.unavailable');
  if (issue === 'too-long') return t('export.review.too_long');
  return t('export.review.content', { fields: issue.fields.map((field) => t(REVIEW_FIELD_LABEL[field])).join(', ') });
}

/** `posed` pictures the panel at those choices, which it then never remembers. */
export function BlueprintImagePanel({ open, entered, which, posed, onDone }: {
  open: boolean; entered: boolean; which: Which; posed?: BlueprintImageOptions; onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [options, setOptions] = useState<BlueprintImageOptions>(() => posed ?? openingBlueprintImageOptions());
  useEffect(() => { if (!posed) rememberBlueprintImageOptions(options); }, [options, posed]);
  const set = <K extends keyof BlueprintImageOptions>(k: K, v: BlueprintImageOptions[K]) => setOptions((o) => ({ ...o, [k]: v }));

  const template = useEditorStore((s) => s.gridState?.template ?? null);
  const version = useSyncExternalStore(watchBlueprintLibrary, blueprintLibraryVersion);
  const whichKey = JSON.stringify(which);
  // Until the split of what is shared is told, the remembered count reads within the number shared.
  const shared = useVersioned(() => blueprintsGoingOut(which).records.length, [whichKey, version]);
  const ready = open && entered;
  // The set, its picture check and the press on its way (`editor/export/blueprint-share-session.ts`).
  const [share] = useState(createBlueprintShare);
  const { composed, composing, unusable, counts, issue, exporting } = useSyncExternalStore(share.subscribe, share.snapshot);
  useEffect(() => { share.watch({ open, ready, which, options, locale, template, version, site: LEGAL.canonicalOrigin }); });
  useEffect(() => () => share.release(), [share]);
  const urls = useImageUrls(composed);
  const [enlarged, setEnlarged] = useState<number | null>(null);
  useEffect(() => { setEnlarged(null); }, [composed]);

  const textReview = useTextReview(open, [], false);
  const notice = useExportNotice(open, `${whichKey}|${JSON.stringify(options)}`, null);
  const [ringed, setRinged] = useState(false);
  useEffect(() => {
    if (!exporting) return undefined;
    const id = setTimeout(() => setRinged(true), RING_AFTER_MS);
    return () => { clearTimeout(id); setRinged(false); };
  }, [exporting]);
  const press = () => void share.press({
    checkText: textReview.check, confirmNotice: (carriesCode) => notice.request(carriesCode), done: onDone,
  });

  const [columns, bodyRef] = useWindowColumns();
  const findings = setFindings(composed, options, t);
  // A set short of an image, or with no image left, says so over the buttons, as the map's window states its cautions.
  const short = composed ? setShortfall(composed, locale) : null;
  const caution = short ? t('blueprint.share_left_out', short) : unusable && !composing ? t('blueprint.share_none_made') : null;
  const count = composed?.images.length ?? 0;

  const controls = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={capStyle}>{t('export.preset')}</div>
        <SegmentedControl wrapLabels={WRAPS_EXPORT_OPTION_LABELS} idPrefix="blueprint-preset" value={options.preset} options={EXPORT_PRESETS}
          render={(p) => t(`export.preset_${p}`)} onChange={(p) => set('preset', p)} />
        <div style={{ ...roleFont('note'), color: skin.muted, lineHeight: 1.4 }}>{t(`blueprint.share_preset_${options.preset}_desc`)}</div>
      </div>
      {/* A small numeric choice, as the picture window's Size is. */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={capStyle}>{t('blueprint.share_per_image')}</div>
        {/* The split's own answer: the count every image holds, and the counts that may be chosen. */}
        <SegmentedControl idPrefix="blueprint-per-image" value={String(counts?.perImage ?? Math.min(options.perImage, Math.max(1, shared)))} options={PER_IMAGE}
          unavailable={(n) => !counts?.active.includes(Number(n))} onChange={(n) => set('perImage', Number(n))} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={capStyle}>{t('export.previews')}</div>
        <SegmentedControl idPrefix="blueprint-previews" value={options.previews} options={BLUEPRINT_PREVIEWS}
          render={(p) => t(`export.previews_${p}`)} onChange={(p) => set('previews', p)} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={capStyle}>{t('blueprint.share_parts')}</div>
        {PARTS.map(([key, label]) => (
          <Row key={key}><Label text={t(label)} /><Switch on={options[key]} onClick={() => set(key, !options[key])} label={t(label)} /></Row>
        ))}
      </div>
      <Expand open={findings.length > 0 || issue !== null}>
        <div role={issue ? 'alert' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {findings.map((text) => <WarnLine key={text} text={text} />)}
          {issue && <div style={{ ...roleFont('note'), color: skin.ink, lineHeight: 1.5 }}>{issueText(issue, t)}</div>}
        </div>
      </Expand>
    </div>
  );

  // A set of several images saves as a zip of those that passed their check.
  const exportLabel = composed && sharedImages(composed) > 1
    ? t('blueprint.share_export_zip', { images: t('export.blueprint_images', { n: count }) }) : t('export.btn_export');
  const actions = (
    <WindowFooter style={{ marginTop: 14, flex: 'none' }}
      lead={caution ? <div role="note" data-testid="blueprint-share-left-out" style={footerCautions}><WarnLine text={caution} /></div> : undefined}
      cancel={<ActionButton appearance="secondary" onClick={onDone}>{t('export.btn_cancel')}</ActionButton>}
      primary={<ActionButton appearance="primary" disabled={!composed || composing || exporting} busy={exporting}
        progress={ringed ? share.share : undefined} onClick={press}>{exportLabel}</ActionButton>} />
  );

  const preview = (
    // Stacked, the grid takes its own height so the window's one scroller reaches every preview; one
    // image, or one enlarged, keeps the fixed plate it is fitted into.
    <div data-testid="blueprint-share-preview" style={{
      minHeight: 0, display: 'flex', flexDirection: 'column',
      ...(columns === 1 ? { flex: 'none', marginBottom: 14, ...(count > 1 && enlarged === null && ready && !composing ? {} : { height: STACKED_PREVIEW_HEIGHT * 2 }) } : null),
    }}>
      <ImageStage composing={composing || !ready} set={composed} urls={urls} enlarged={enlarged} onEnlarge={setEnlarged} stacked={columns === 1} />
    </div>
  );

  return (
    <div ref={bodyRef} data-columns={columns} style={{ position: 'relative', display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      {notice.notice}
      {columns === 2 ? (
        <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 24, flex: '1 1 auto', minHeight: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}><WindowBody>{controls}</WindowBody>{actions}</div>
          {preview}
        </div>
      ) : (
        <>
          <WindowBody contentStyle={{ display: 'flex', flexDirection: 'column' }}>{preview}{controls}</WindowBody>
          {actions}
        </>
      )}
    </div>
  );
}

/** The plate the images stand on: every image of the set, or the one pressed enlarged. One image
 *  already fills the plate, so it has no Enlarge of its own; the footer's Export saves every image. */
function ImageStage({ composing, set, urls, enlarged, onEnlarge, stacked }: {
  composing: boolean; set: BlueprintShareSet | null; urls: readonly string[]; enlarged: number | null;
  onEnlarge: (index: number | null) => void;
  /** Over the options in one column: the previews stand side by side, every one in view, and the
   *  images' own headers name their parts. */
  stacked: boolean;
}) {
  const t = useT();
  const swap = useTransition('export.preview.swap');
  const turn = useTransition('blueprint.share.enlarge');
  const count = set?.images.length ?? 0;
  const ready = !composing && set !== null && urls.length === count;
  const one = enlarged !== null && enlarged < count ? enlarged : null;
  // An image keeps its own number in the set, as its header writes it, whatever else passed its check.
  const shared = set ? sharedImages(set) : 0;
  const numbered = (i: number) => (set?.images[i]?.index ?? i) + 1;
  const part = (i: number) => (shared > 1 ? t('export.blueprint_part', { i: numbered(i), n: shared }) : null);
  return (
    <div style={stage}>
      <AnimatePresence initial={false} mode="popLayout">
        {!ready ? (
          <motion.div key="loading" role="status" aria-label={t('export.load_t')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={swap} style={hint}>
            {composing ? <Spinner /> : null}
            <div aria-hidden>{composing ? t('export.load_t') : t('export.fail_t')}</div>
          </motion.div>
        ) : one !== null ? (
          <motion.div key={`one-${one}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={turn} style={enlargedBox}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <WindowBack label={t('blueprint.share_all_images')} onPress={() => onEnlarge(null)} />
              <span style={caption}>{part(one)}</span>
            </div>
            <ZoomablePicture src={urls[one]!} alt={part(one) ?? ''} testId="blueprint-share-enlarged" />
          </motion.div>
        ) : count === 1 ? (
          <motion.div key={`only-${urls[0]}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={swap} style={enlargedBox}>
            {/* The one image left of a set of several says which it is. */}
            {part(0) ? <span style={caption}>{part(0)}</span> : null}
            <ZoomablePicture src={urls[0]!} alt={part(0) ?? ''} />
          </motion.div>
        ) : (
          <motion.div key={`all-${urls.join('|')}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={swap}
            style={{ ...grid, gridTemplateColumns: stacked ? `repeat(${Math.min(count, STACKED_COLUMNS)}, minmax(0, 1fr))` : 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            {set!.images.map((image, i) => (
              <div key={urls[i]} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                <ActionButton interaction="row" aria-label={t('blueprint.share_enlarge', { i: numbered(i) })} onClick={() => onEnlarge(i)} style={thumbButton}>
                  <img src={urls[i]} alt="" style={{ ...thumbImage, aspectRatio: `${image.width} / ${image.height}` }} />
                </ActionButton>
                {/* A whole set's numbers are read off its images' headers; a short one's stand under each image. */}
                {stacked && shared === count ? null : <span style={caption}>{part(i)}</span>}
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** How many previews stand in a row over the options in one column. */
const STACKED_COLUMNS = 3;

const stage: CSSProperties = { position: 'relative', flex: 1, minHeight: 0, borderRadius: radii.lg, background: skin.inset, overflow: 'auto', padding: 12, display: 'flex', flexDirection: 'column' };
const hint: CSSProperties = { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: skin.muted, fontFamily: font.family, ...roleFont('label') };
const grid: CSSProperties = { display: 'grid', gap: 14, alignItems: 'start' };
const thumbButton: CSSProperties = { display: 'block', width: '100%', padding: 0, border: 'none', background: 'transparent', borderRadius: radii.chip, overflow: 'hidden' };
const thumbImage: CSSProperties = { display: 'block', width: '100%', height: 'auto', borderRadius: radii.chip, userSelect: 'none' };
const enlargedBox: CSSProperties = { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 };
const zoomStage: CSSProperties = { position: 'relative', flex: '1 1 auto', minHeight: 0, overflow: 'hidden', borderRadius: radii.chip };
const zoomImage: CSSProperties = { width: '100%', height: '100%', objectFit: 'contain', userSelect: 'none', pointerEvents: 'none' };

/** One image filling the plate, which pans and zooms as the map's image preview does. */
function ZoomablePicture({ src, alt, testId }: { src: string; alt: string; testId?: string }) {
  const t = useT();
  const pz = usePanZoom();
  return (
    <div {...pz.stageProps} style={{ ...zoomStage, ...pz.stageProps.style }}>
      <div style={{ position: 'absolute', inset: 0, ...pz.viewStyle }}>
        <img src={src} alt={alt} data-testid={testId} draggable={false} style={zoomImage} />
      </div>
      <PanZoomResetHint show={pz.showResetHint} label={t('export.preview_reset_hint')} />
    </div>
  );
}
const caption: CSSProperties = { ...roleFont('note'), color: skin.muted, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
