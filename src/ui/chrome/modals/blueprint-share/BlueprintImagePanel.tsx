/*
 * The blueprint share window's Image: the Share or Plain Image choice and the parts the image may
 * show, remembered between visits; every image of the set previewed on the share picture's plate, a
 * press enlarging one; and one Export saving them all, as one PNG or one zip.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useLocale, useT } from '../../../../i18n/context';
import {
  beginBlueprintPictureCheck, composeBlueprintShare, exportBlueprintImages, openingBlueprintImageOptions, pressShare,
  rememberBlueprintImageOptions, type BlueprintScope, type BlueprintShareSet, type PressProgress,
} from '../../../../editor/export/blueprint-image-export';
import { blueprintLibraryVersion, blueprintsGoingOut, watchBlueprintLibrary } from '../../../../editor/editing/blueprint';
import type { ReviewIssue } from '../../../../editor/review/text-review';
import { BLUEPRINT_PREVIEWS, BLUEPRINTS_PER_IMAGE, EXPORT_PRESETS, isImportable } from '../../../../io/export/facts';
import type { BlueprintImageOptions } from '../../../../io/export/types';
import { LEGAL } from '../../../../legal/config';
import { useEditorStore } from '../../../../state/store';
import { ActionButton } from '../../../primitives/ActionButton';
import { Expand } from '../../../primitives/Expand';
import { SegmentedControl } from '../../../primitives/SegmentedControl';
import { Spinner } from '../../../primitives/Spinner';
import { Switch } from '../../../primitives/Switch';
import { usePanZoom } from '../../../primitives/use-pan-zoom';
import { useVersioned } from '../../../primitives/use-versioned';
import { PanZoomResetHint } from '../../../primitives/pan-zoom-stage';
import { WindowBack, WindowBody, WindowFooter } from '../../../primitives/Window';
import { radii, font } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { skin } from '../../../design/window-skin';
import { useTransition } from '../../../design/motion/use-motion';
import { WRAPS_EXPORT_OPTION_LABELS } from '../../../../platform/build/edition';
import { CodeWarn, Label, Row, capStyle } from '../export/ExportControls';
import { useExportNotice } from '../export/review/ExportNotice';
import { useTextReview } from '../export/review/use-text-review';
import { REVIEW_FIELD_LABEL } from '../export/review/review-fields';
import { STACKED_PREVIEW_HEIGHT, useWindowColumns } from '../use-window-columns';

type Which = BlueprintScope;

/** The parts the image may show, each a switch, in the window's order. */
const PARTS = [
  ['anonymous', 'blueprint.share_opt_anonymous'], ['items', 'blueprint.share_opt_items'],
  ['ruler', 'blueprint.share_opt_ruler'], ['footer', 'export.opt_footer'],
] as const satisfies readonly (readonly [Exclude<keyof BlueprintImageOptions, 'preset' | 'perImage' | 'previews'>, string])[];

/** How long the choices rest before the images are composed again, in ms: a run of switches composes once. */
const COMPOSE_AFTER_MS = 200;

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
  if (set.images.some((image) => image.codeDense)) out.push(t('blueprint.share_dense'));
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
  // An image never holds more blueprints than the share has, so a larger count reads as that many.
  const shared = useVersioned(() => blueprintsGoingOut(which).records.length, [whichKey, version]);
  const [composed, setComposed] = useState<BlueprintShareSet | null>(null);
  const [composing, setComposing] = useState(true);
  const ready = open && entered;
  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    setComposing(true);
    const id = setTimeout(() => {
      void composeBlueprintShare({ which, options, site: LEGAL.canonicalOrigin }, controller.signal).then((made) => {
        if (controller.signal.aborted) return;
        setComposed(made);
        setComposing(false);
      }, (e: unknown) => {
        console.error('[export] blueprint preview failed', e);
        if (!controller.signal.aborted) { setComposed(null); setComposing(false); }
      });
    }, COMPOSE_AFTER_MS);
    return () => { controller.abort(); clearTimeout(id); };
    // The library and the planet the pictures stand on are read by their versions.
  }, [ready, which, options, locale, template, version]);
  // The picture check of these blueprints starts once their previews stand, so Export waits less.
  const previewed = composed !== null;
  useEffect(() => {
    if (!ready || !previewed) return undefined;
    const controller = new AbortController();
    beginBlueprintPictureCheck(which, controller.signal);
    return () => controller.abort();
    // The library and the planet the pictures stand on are read by their versions.
  }, [ready, previewed, which, template, version]);
  const urls = useImageUrls(composed);
  const [enlarged, setEnlarged] = useState<number | null>(null);
  useEffect(() => { setEnlarged(null); }, [composed]);

  const textReview = useTextReview(open, [], false);
  const notice = useExportNotice(open, `${whichKey}|${JSON.stringify(options)}`, null);
  const [issue, setIssue] = useState<ReviewIssue | 'blocked' | null>(null);
  const [exporting, setExporting] = useState(false);
  const run = useRef<AbortController | null>(null);
  const progress = useRef<PressProgress | null>(null);
  const [ringed, setRinged] = useState(false);
  const readProgress = useCallback((now: number) => (progress.current ? pressShare(progress.current, now) : 0), []);
  useEffect(() => { setIssue(null); run.current?.abort(); run.current = null; setExporting(false); }, [options, whichKey, open]);
  useEffect(() => () => run.current?.abort(), []);
  useEffect(() => {
    if (!exporting) return undefined;
    const id = setTimeout(() => setRinged(true), RING_AFTER_MS);
    return () => { clearTimeout(id); setRinged(false); };
  }, [exporting]);

  async function press() {
    if (run.current || !composed) return;
    const controller = new AbortController();
    run.current = controller;
    setExporting(true);
    setIssue(null);
    progress.current = null;
    const hooks = {
      signal: controller.signal,
      checkText: textReview.check,
      confirmNotice: (carriesCode: boolean) => notice.request(carriesCode),
      progress: (at: PressProgress) => { if (run.current === controller) progress.current = at; },
    };
    try {
      const outcome = await exportBlueprintImages({ which, options, site: LEGAL.canonicalOrigin, composed }, hooks);
      if (controller.signal.aborted) return;
      if (outcome.status === 'held') setIssue(outcome.issue);
      if (outcome.status === 'blocked') setIssue('blocked');
      if (outcome.status === 'done') onDone();
    } finally {
      if (run.current === controller) { run.current = null; setExporting(false); }
    }
  }

  const [columns, bodyRef] = useWindowColumns();
  const findings = setFindings(composed, options, t);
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
        <SegmentedControl idPrefix="blueprint-per-image" value={String(Math.min(options.perImage, Math.max(1, shared)))} options={PER_IMAGE}
          unavailable={(n) => shared > 0 && Number(n) > shared} onChange={(n) => set('perImage', Number(n))} />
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
          {findings.map((text) => <CodeWarn key={text} text={text} />)}
          {issue && <div style={{ ...roleFont('note'), color: skin.ink, lineHeight: 1.5 }}>{issueText(issue, t)}</div>}
        </div>
      </Expand>
    </div>
  );

  const exportLabel = count > 1 ? t('blueprint.share_export_zip', { images: t('export.blueprint_images', { n: count }) }) : t('export.btn_export');
  const actions = (
    <WindowFooter style={{ marginTop: 14, flex: 'none' }}
      cancel={<ActionButton appearance="secondary" onClick={onDone}>{t('export.btn_cancel')}</ActionButton>}
      primary={<ActionButton appearance="primary" disabled={!composed || composing || exporting} busy={exporting}
        progress={ringed ? readProgress : undefined} onClick={() => void press()}>{exportLabel}</ActionButton>} />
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
  const part = (i: number) => (count > 1 ? t('export.blueprint_part', { i: i + 1, n: count }) : null);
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
            <ZoomablePicture src={urls[0]!} alt="" />
          </motion.div>
        ) : (
          <motion.div key={`all-${urls.join('|')}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={swap}
            style={{ ...grid, gridTemplateColumns: stacked ? `repeat(${Math.min(count, STACKED_COLUMNS)}, minmax(0, 1fr))` : 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            {set!.images.map((image, i) => (
              <div key={urls[i]} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                <ActionButton interaction="row" aria-label={t('blueprint.share_enlarge', { i: i + 1 })} onClick={() => onEnlarge(i)} style={thumbButton}>
                  <img src={urls[i]} alt="" style={{ ...thumbImage, aspectRatio: `${image.width} / ${image.height}` }} />
                </ActionButton>
                {stacked ? null : <span style={caption}>{part(i)}</span>}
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
