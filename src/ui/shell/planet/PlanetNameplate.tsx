/**
 * The planet session's nameplate: Back, the planet's name and Done on one plate on the mode row's ink line,
 * centred while the span allows, then sliding, then the name giving up width. The toast band moves below
 * it (`nameplate-layout.ts:toastBandShift`). Back asks before discarding drawn work; Done waits for ground and grows the save
 * panel, which a press on the name opens at its field.
 */
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from 'framer-motion';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { type GridState } from '../../../core/model/types';
import { joinList } from '../../../i18n/locale-info';
import { localizedName, quantityParams, useLocale, useT } from '../../../i18n/context';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { pendingLandmarks, reviewOpenCount, sessionFrame, sessionHasGround } from '../../../state/session/planet-canvas';
import { useEditorStore } from '../../../state/store';
import { pressCommand, runCommand } from '../../../editor/commands/run';
import { TOUCH_TARGET, useGlidingChromeScale, useViewportSize } from '../../design/scale';
import { useGlidingChromeLift } from '../../primitives/surface/chrome-layer';
import { useToastBandShift } from '../../chrome/notices/toast-band';
import { btnReset, font, radii, z } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { INK, PLATE_INK, SEA } from '../../design/tokens';
import { cozyPanel, skin, windowCard } from '../../design/window-skin';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { useNameReveal } from '../../primitives/callout/use-name-reveal';
import { Switch } from '../../primitives/controls/Switch';
import { AnchoredConfirm, anchoredCardMotion, anchoredOrigin } from '../../primitives/window/AnchoredConfirm';
import { useFloatingPosition } from '../../primitives/surface/use-floating-position';
import { BackIcon, CheckIcon, EditIcon } from '../../primitives/marks/line-glyphs';
import { PlanetStill } from '../../chrome/modals/planet/PlanetStill';
import { useSurfaceScope } from '../../primitives/surface/surface-scope';
import { PlanetNameField, usePlanetNameReview } from '../../chrome/modals/planet/PlanetNameField';
import { sessionModes, TOP_RIGHT_TOP } from '../frame';
import { useFrameLayout } from '../frame-layout';
import { LANDSCAPE_MODE_ROW } from '../frame-plan';
import { EDGE_RIGHT } from '../units';
import { useFrameZoom } from '../use-frame-zoom';
import { leavingLosesWork } from '../../../editor/planet/planet-editing';
import { useSessionPlanetName } from './use-planet-session';
import { useCanvasFact } from '../../session/readings/use-canvas-fact';
import { NAME_GAP, NAME_LEAST, NAME_PAD, PANEL_GAP, PEN, nameplateBottom, nameplateSpan, nameplateTop, toastBandShift } from './nameplate-layout';
import { useMorph } from '../../primitives/morph';
import { PLATE_BUTTON as BUTTON, PlateBody, plateButton, plateRule } from './MapPlate';

/** Inset of the controls from the plate's ends, and the space between them, in css px. */
const PLATE_PAD = 4;
const PLATE_GAP = 4;
const NAME_MAX_W = 220;
const TICK = 18;
const PANEL_PAD = 16;
/** The panel's width with its picture above the name, and beside it. */
const STACKED_W = 380;
const SIDE_W = 460;
/** The least room under the plate, in css px, the picture stands above the name in; a shorter
 *  window sets it beside the name. */
const STACKED_ROOM = 400;
const STACKED_SHOT_H = 160;
const SIDE_SHOT = { w: 168, h: 126 };
/** The picture's margin around the planet's land, in css px. */
const SHOT_MARGIN = 12;
const DISCARD_W = 360;
/** Padding of a scanned planet's review segment, between its rule and Done, in css px. */
const REVIEW_PAD = { start: 10, end: 6 };
const REVIEW_GAP = 8;

const iconButton: CSSProperties = {
  ...btnReset, width: BUTTON, height: BUTTON, flex: 'none', borderRadius: '50%',
  display: 'flex', alignItems: 'center', justifyContent: 'center', color: INK,
};

export function PlanetNameplate({ motionProps }: {
  /** The shell's chrome swap, so the plate arrives and leaves with the rest of the session pose. */
  motionProps?: Record<string, unknown>;
}) {
  const t = useT();
  const backName = useNameReveal(t('planet.back'));
  const chrome = useGlidingChromeScale();
  // The plate and what it opens follow the chrome scale, raised in touch mode until their 44 px
  // buttons reach a fingertip. Its row and the toast band are placed in its own px.
  const { zoom, weights } = useGlidingChromeLift(BUTTON);
  const frameZoom = useFrameZoom();
  const top = nameplateTop(frameZoom, zoom);
  const review = useEditorStore((s) => s.planetSession?.review);
  const viewport = useViewportSize();
  const layout = useFrameLayout();
  const modes = useEditorStore((s) => sessionModes(s.planetSession).length);
  const span = nameplateSpan(viewport.w, frameZoom, zoom,
    layout ?? { width: viewport.w / frameZoom, edgeRight: EDGE_RIGHT, cornerTop: TOP_RIGHT_TOP, modeRow: LANDSCAPE_MODE_ROW }, modes);
  const editing = useEditorStore((s) => s.planetSession?.entryId != null);
  // The shown name follows the language and the background name check until the visitor types one.
  const fallback = useSessionPlanetName();
  const [draft, setDraft] = useState<string | null>(null);
  const [asking, setAsking] = useState<'discard' | 'save' | null>(null);
  // Bumped by a press on the name, so an open panel takes the keyboard to its field again.
  const [nameAsk, setNameAsk] = useState(0);
  const ground = useCanvasFact(sessionHasGround);
  const plateRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const close = () => setAsking(null);
  const name = draft ?? fallback;
  const shown = name.trim() || fallback;

  useToastBandShift(toastBandShift(nameplateBottom(frameZoom, zoom), zoom, chrome));

  const back = () => {
    if (asking === 'discard') { close(); return; }
    // `planet.leave` keeps a planet with work unless told to discard, so the question comes first.
    if (leavingLosesWork()) setAsking('discard');
    else pressCommand('planet.leave');
  };
  const rename = () => { setAsking('save'); setNameAsk((n) => n + 1); };
  const save = (asCopy: boolean) => {
    const trimmed = name.trim();
    if (!trimmed || !ground) return;
    // A save that did not finish keeps the panel and the session, so nothing drawn is lost.
    void runCommand('planet.finish', { name: trimmed, copy: asCopy }).then((outcome) => { if (outcome.ok) close(); });
  };

  const surface: CSSProperties = { fontFamily: font.family, color: INK, pointerEvents: 'auto' };
  // The spacers hold the plate on the window's centre while it fits, and the one on the wider side
  // gives way first when it does not. The assistant cannot dock during a session, so the window is
  // the frame.
  const lean = (span.centre - span.left) - (span.right - span.centre);
  const spacer = (basis: number): CSSProperties => ({ flex: `1 1 ${Math.max(0, basis) / zoom}px`, minWidth: 0 });

  const morph = useMorph('nameplate');
  // Portalled out of the frame, whose zoom and layout containment would otherwise scale the plate
  // a second time; each surface carries its own zoom.
  return createPortal(
    <>
      <motion.div
        {...motionProps}
        {...morph}
        data-testid="planet-nameplate"
        style={{
          position: 'fixed', top, left: span.left / zoom, width: Math.max(0, span.right - span.left) / zoom,
          zoom, ...weights, display: 'flex', pointerEvents: 'none', zIndex: z.panel,
        }}
      >
        <span aria-hidden style={spacer(lean)} />
        <PlateBody bodyRef={plateRef} testId="planet-nameplate-plate" gap={PLATE_GAP} padding={`0 ${PLATE_PAD}px`} style={{ flex: 'none' }}>
            <ActionButton ref={backRef} data-testid="planet-back" interaction="tile"
              {...backName.bind} aria-label={t('planet.back')} onClick={back} style={iconButton}>
              <BackIcon />
              {backName.bubble}
            </ActionButton>
            <span aria-hidden style={plateRule} />
            <ActionButton data-testid="planet-name" interaction="pill"
              aria-label={t('planet.rename_named', { name: shown })} aria-expanded={asking === 'save'} onClick={rename} title={shown}
              style={{ ...btnReset, display: 'flex', alignItems: 'center', gap: NAME_GAP, height: BUTTON, padding: `0 ${NAME_PAD}px`, borderRadius: radii.pill, color: PLATE_INK, flex: '0 1 auto', minWidth: NAME_LEAST }}>
              <span style={{ ...roleFont('head'), minWidth: 0, maxWidth: NAME_MAX_W, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shown}</span>
              <span aria-hidden style={{ display: 'flex', color: skin.muted, flex: 'none' }}><EditIcon size={PEN} /></span>
            </ActionButton>
            {review && <span aria-hidden style={plateRule} />}
            {review && <ReviewSegment cells={review.cells.length} landmark={review.landmark} />}
            <ActionButton appearance="primary" interaction="pill" data-testid="planet-done"
              disabled={!ground} aria-expanded={asking === 'save'}
              onClick={() => setAsking(asking === 'save' ? null : 'save')}
              style={plateButton}>
              <CheckIcon size={TICK} />
              {t('planet.done')}
            </ActionButton>
        </PlateBody>
        <span aria-hidden style={spacer(-lean)} />
      </motion.div>
      <AnimatePresence>
        {asking === 'save' && (
          <SavePanel key="save" style={{ ...surface, zoom, ...weights, zIndex: z.opened }}
            zoom={zoom} anchor={plateRef} trigger={plateRef}
            editing={editing} ground={ground} name={name} known={fallback} onName={setDraft} nameAsk={nameAsk}
            onSave={save} onCancel={close} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {asking === 'discard' && (
          <AnchoredConfirm key="discard" anchor={plateRef} trigger={backRef} align="start" zoom={zoom}
            width={DISCARD_W} helpTarget={{ page: 'planet' }} style={{ zoom, ...weights }}
            title={t('planet.discard_title')} cancelLabel={t('planet.keep_editing')} confirmLabel={t('planet.discard')}
            onCancel={close} onConfirm={() => { close(); pressCommand('planet.leave', { discard: true }); }} />
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}

/** `pendingLandmarks` of the live session, as their ids joined by spaces, so a reading compares by value. */
function pendingIds(state: GridState | null): string {
  return pendingLandmarks(useEditorStore.getState().planetSession, state).join(' ');
}

/** `reviewOpenCount` of the live session. */
function openCount(state: GridState | null): number {
  return reviewOpenCount(useEditorStore.getState().planetSession, state);
}

/** A scanned planet's segment of the plate: how many places to check, the inferred landmark and each
 *  landmark still to place counted as one, and the switch that shows them on the map. Its title spells
 *  the count out. */
function ReviewSegment({ cells, landmark }: { cells: number; landmark: boolean }) {
  const t = useT();
  const locale = useLocale();
  const pending = useCanvasFact(pendingIds).split(' ').filter(Boolean);
  const open = useCanvasFact(openCount);
  const shown = useEditorStore((s) => s.planetReviewShown);
  const key = landmark ? 'planet.review_count_landmark' : 'planet.review_count';
  const counted = t(key, quantityParams(locale, { n: cells }));
  const names = pending.map((id) => { const item = getCatalogItem(id); return item ? localizedName(item.name, locale) : id; });
  const full = names.length ? t('planet.review_with_unplaced', { review: counted, name: joinList(locale, names) }) : counted;
  // The count is short; what it counts, and the items not yet placed, read in full when reached for.
  const said = useNameReveal(full, 'below');
  return (
    <div data-testid="planet-review" {...said.bind} style={{
      display: 'flex', alignItems: 'center', gap: REVIEW_GAP, height: BUTTON, flex: 'none', whiteSpace: 'nowrap',
      paddingInline: `${REVIEW_PAD.start}px ${REVIEW_PAD.end}px`,
    }}>
      <span data-testid="planet-review-count" style={{ ...roleFont('label'), color: PLATE_INK }}>
        {t('planet.review_short', quantityParams(locale, { n: open }))}
      </span>
      <Switch on={shown} onClick={() => pressCommand('planet.review_shown', { on: !shown })} label={t('planet.review_toggle')} />
      {said.bubble}
    </div>
  );
}

function SavePanel({ style, zoom, anchor, trigger, editing, ground, name, known, onName, nameAsk, onSave, onCancel }: {
  style: CSSProperties;
  /** The zoom the panel draws at. */
  zoom: number;
  /** The plate the panel grows from and follows. */
  anchor: RefObject<HTMLElement | null>;
  trigger: RefObject<HTMLElement | null>;
  editing: boolean;
  /** Whether the planet has ground to save; the name stays editable without it. */
  ground: boolean;
  name: string;
  /** The name the planet already carries, or the generated default; it needs no check. */
  known: string;
  onName: (name: string) => void;
  nameAsk: number;
  onSave: (asCopy: boolean) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const present = useIsPresent();
  const reduced = useReducedMotionConfig() === true;
  const [stacked, setStacked] = useState(true);
  const floating = useFloatingPosition({ open: present, anchor, zoom, width: stacked ? STACKED_W : SIDE_W, gap: PANEL_GAP, align: 'center' });
  const ref = floating.ref;
  // The picture stands above the name where the window leaves the panel `STACKED_ROOM` under the
  // plate, read from the placement that also caps the panel's height.
  const room = floating.placement?.room;
  useLayoutEffect(() => { if (room !== undefined) setStacked(room >= STACKED_ROOM); }, [room]);
  const fieldRef = useRef<HTMLInputElement>(null);
  const [frame] = useState(() => { const s = useEditorStore.getState().gridState; return s ? sessionFrame(s) : null; });
  const check = usePlanetNameReview(present, name, known);
  const saveable = ground && check.approved;
  const submit = (asCopy: boolean) => { if (saveable) check.commit(() => onSave(asCopy)); };
  const title = t(editing ? 'planet.save_title_edit' : 'planet.save_title_new');

  useSurfaceScope({ open: present, root: ref, trigger, onClose: onCancel, focus: 'contain', outside: true });
  // After the surface's own initial focus, so the name is what the keyboard lands on.
  useEffect(() => { fieldRef.current?.focus(); fieldRef.current?.select(); }, [nameAsk]);

  const shot = stacked
    ? { width: '100%', height: STACKED_SHOT_H }
    : { width: SIDE_SHOT.w, height: SIDE_SHOT.h, flex: 'none' };
  const nameBlock = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minWidth: 0 }}>
      {frame && (
        <span style={{ ...roleFont('note'), alignSelf: 'flex-start', padding: '4px 10px', borderRadius: radii.pill, background: skin.inset, color: skin.plateInk }}>
          {t('planet.chunks', { w: frame.cols, h: frame.rows })}
        </span>
      )}
      <PlanetNameField check={check} inputRef={fieldRef} value={name} onChange={onName} onSubmit={() => submit(false)} />
    </div>
  );

  return (
    <motion.div
      ref={ref}
      {...floating.piece}
      role="dialog"
      aria-label={title}
      data-testid="planet-save-panel"
      {...anchoredCardMotion(reduced)}
      style={{
        ...cozyPanel, ...windowCard, ...style, ...floating.style, boxSizing: 'border-box',
        overflowX: 'hidden', overflowY: 'auto',
        transformOrigin: anchoredOrigin(!!floating.placement?.above, 'center', floating.placement?.anchorX),
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: PANEL_PAD }}>
        <div style={{ display: 'flex', flexDirection: stacked ? 'column' : 'row', gap: stacked ? 12 : 14 }}>
          <PlanetShot style={shot} />
          {nameBlock}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          {editing && (
            <ActionButton appearance="tertiary" hoverFill={skin.inset} disabled={!saveable} style={{ ...choice, marginInlineEnd: 'auto' }} onClick={() => submit(true)}>
              {t('planet.save_copy')}
            </ActionButton>
          )}
          <ActionButton appearance="secondary" style={choice} onClick={onCancel}>{t('planet.keep_editing')}</ActionButton>
          <ActionButton appearance="primary" disabled={!saveable} style={choice} onClick={() => submit(false)}>
            {t('planet.save_title_new')}
          </ActionButton>
        </div>
      </div>
    </motion.div>
  );
}

/** A choice wraps its words rather than shrink, and stays a fingertip tall. */
const choice: CSSProperties = { flex: '0 1 auto', minWidth: 88, minHeight: TOUCH_TARGET, whiteSpace: 'normal', overflowWrap: 'anywhere' };

/** The planet as it stands, fitted to its land, drawn as Change Planet draws it. */
function PlanetShot({ style }: { style: CSSProperties }) {
  const state = useEditorStore((s) => s.gridState);
  if (!state) return null;
  return (
    <PlanetStill template={state.template} state={state} margin={SHOT_MARGIN} style={{
      display: 'block', borderRadius: radii.md, background: SEA,
      border: `1.5px solid ${skin.line}`, boxSizing: 'border-box', ...style,
    }} />
  );
}
