import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { motion, AnimatePresence, useReducedMotionConfig } from 'framer-motion';
import { radii, font } from '../../../design/styles';
import { skin } from '../../../design/window-skin';
import { roleFont, roleSize } from '../../../design/text-weight';
import { Spinner } from '../../../primitives/marks/Spinner';
import { useLocale, useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import type { PictureChoices } from '../../../../io/export/types';
import type { MapNotes } from '../../../../core/model/types';
import type { MapProvenanceSummary } from '../../../../core/provenance/types';
import { createPreviewSession, type PreviewPicture } from '../../../../editor/export/preview-session';
import type { PictureRange } from '../../../../editor/export/picture-range';
import type { HostMark } from '../../../../io/export/run/brand';
import { LEGAL } from '../../../../legal/config';
import { CodeWarn } from './ExportControls';
import type { ShareCodeIssue } from './use-share-code';
import { usePanZoom } from '../../../primitives/media/use-pan-zoom';
import { PanZoomResetHint, stageOutline } from '../../../primitives/media/pan-zoom-stage';
import { useStylizeVersions } from './stylize/use-stylize-versions';
import { useTransition } from '../../../design/motion/use-motion';
import { useEffectEvent } from '../../../primitives/render/use-effect-event';

/** Interactive export preview: the picture `editor/export/preview-session.ts` paints, on a stage
 *  that pans with a drag, zooms with the wheel and resets on a double-click.
 *
 *  `open` gates every capture and resets the view, and is a prop rather than a store read: the
 *  window this preview sits in is not always the one the `modals.export` flag describes. */
export function ExportPreview({
  open, preparing = open, checkingMap = false, options, words, summary, codeImg, codePending, codeIssue, footerTokens, mark = null, range = null,
}: {
  open: boolean; preparing?: boolean; checkingMap?: boolean; options: PictureChoices;
  /** The title and description the picture may show, or null to paint it without its words. */
  words: MapNotes | null;
  summary: MapProvenanceSummary | null;
  codeImg?: HTMLCanvasElement | null; codePending?: boolean; codeIssue?: ShareCodeIssue | null; footerTokens?: Record<string, string>;
  /** The footer QR the deployment's host made, in place of the site's. */
  mark?: HostMark | null;
  /** The range of the map the picture shows (`editor/export/picture-range.ts`); the whole map when null. */
  range?: PictureRange | null;
}) {
  const t = useT();
  const statusTransition = useTransition('export.preview.status');
  const live = useEditorStore((s) => s.gridState);
  const state = range?.map ?? live;
  const locale = useLocale();
  const shots = useEditorStore((s) => s.export3dShots);
  // A stylize selection changes what the map band is, so it is part of what the session holds.
  const { selected: stylizeSelected } = useStylizeVersions();
  const [session] = useState(createPreviewSession);
  const { loading, baseMap, picture: painted } = useSyncExternalStore(session.subscribe, session.snapshot);
  useEffect(() => {
    session.watch({
      open, state, range, options, words, summary, locale, aiTag: t('export.ai_tag'), illustration: stylizeSelected?.id ?? null, shots,
      codeImg: codeImg ?? null, codePending: codePending ?? false, footerTokens, site: mark ?? LEGAL.canonicalOrigin,
    });
  });
  useEffect(() => () => session.release(), [session]);
  const busy = checkingMap || (preparing && loading);
  const hidden = !open || busy;
  // The pictures on the stage, oldest first: each fades in over those before it, which leave once it
  // has landed, so a run of quick changes ends on the newest without the stage showing through.
  const [pictures, setPictures] = useState<PreviewPicture[]>([]);
  const picture = pictures[pictures.length - 1] ?? null;
  const reduced = useReducedMotionConfig();
  const shown = reduced ? pictures.slice(-1) : pictures;
  // A picture replaces the ones before at once under reduced motion, as no landing comes to retire
  // them, and on a stage that stood hidden as it was painted, which shows it again without a fade.
  const [taken, setTaken] = useState<PreviewPicture | null>(null);
  if (painted !== taken) {
    setTaken(painted);
    if (painted) setPictures((all) => (reduced || !open || checkingMap || (preparing && painted.overLoading) ? [painted] : [...all, painted]));
  }
  const landed = useCallback((id: number) => {
    setPictures((all) => { const at = all.findIndex((p) => p.id === id); return at > 0 ? all.slice(at) : all; });
  }, []);
  useEffect(() => { if (hidden) setPictures((all) => (all.length > 1 ? all.slice(-1) : all)); }, [hidden]);
  // Drag/wheel/double-click and the transient reset hint, shared with the stylize studio's canvas.
  const pz = usePanZoom();
  const resetView = useEffectEvent(pz.reset);
  useEffect(() => { resetView(); }, [open, baseMap]);

  const statusLabel = t(checkingMap ? 'export.map_check.checking' : 'export.load_t');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, flex: 1 }}>
      <div {...pz.stageProps} style={{ ...stage, ...pz.stageProps.style }}>
        {busy && <div role="status" aria-live="polite" aria-label={statusLabel} style={{ ...hintStyle, textAlign: 'center', padding: 16 }}>
          <Spinner />
          <div aria-hidden style={{ display: 'grid' }}>
            <AnimatePresence initial={false}>
              <motion.div key={statusLabel} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={statusTransition} style={{ gridArea: '1 / 1' }}>{statusLabel}</motion.div>
            </AnimatePresence>
          </div>
        </div>}
        {!hidden && picture && (
          // The moved layer holds every picture of a swap, so a zoomed view carries through it.
          <div style={{ position: 'absolute', inset: 0, ...pz.viewStyle }}>
            <AnimatePresence initial={false}>
              {shown.map((p) => (
                <PreviewPicture key={p.id} canvas={p.canvas} current={p === picture} onLanded={() => landed(p.id)} />
              ))}
            </AnimatePresence>
          </div>
        )}
        {!hidden && !picture && <div style={hintStyle}><div style={{ fontSize: roleSize('title') }}>🗺️</div><div>{t('export.fail_t')}</div></div>}
        <PanZoomResetHint show={pz.showResetHint} label={t('export.preview_reset_hint')} />
        <div style={stageOutline} aria-hidden />
      </div>
      {codeIssue && <CodeWarn text={t(codeIssue)} />}
    </div>
  );
}

/** One composed picture on the stage; only the newest is the preview `data-export-preview` names. */
function PreviewPicture({ canvas, current, onLanded }: { canvas: HTMLCanvasElement; current: boolean; onLanded: () => void }) {
  const swap = useTransition('export.preview.swap');
  const reduced = useReducedMotionConfig();
  const draw = useCallback((el: HTMLCanvasElement | null) => { el?.getContext('2d')?.drawImage(canvas, 0, 0); }, [canvas]);
  return (
    <motion.canvas ref={draw} width={canvas.width} height={canvas.height} data-export-preview={current ? '' : undefined} aria-hidden
      initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={swap}
      onAnimationComplete={onLanded} style={pictureStyle} />
  );
}

const pictureStyle: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', borderRadius: radii.chip, userSelect: 'none' };
const stage: CSSProperties = { position: 'relative', flex: 1, minHeight: 0, borderRadius: radii.lg, background: skin.inset, display: 'grid', placeItems: 'center', overflow: 'hidden' };
const hintStyle: CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, color: skin.muted, fontFamily: font.family, ...roleFont('label') };
