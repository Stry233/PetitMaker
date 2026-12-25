import { framerMotion } from '../../design/motion';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useChromeLayer } from '../../primitives/surface/chrome-layer';
import { NOTICE_CONTROL, useNoticeZoom } from './NoticeBar';
import type { CSSProperties } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { cursors, font, radii, z } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { useEditorStore } from '../../../state/store';
import { anyModalOpen } from '../../../state/slices/shell';
import { tourCardsStand } from '../../../state/onboarding/tour-gates';
import { setToastPresenter, type ToastAction, type ToastType } from '../../../platform/channels/toast-bus';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { TOAST_BAND_DEPTH_VAR, TOAST_GAP, TOAST_TOP, bandCentre, bandMaxWidth, fromChromePx } from './toast-band';
import { useObservedHeight } from '../../primitives/render/use-observed-size';
import { useRootCssVars } from '../../primitives/render/use-root-css-vars';
import { useLayoutShape } from '../../design/input-mode';
import { useGlidingChromeScale, useViewportSize } from '../../design/scale';
import { PANEL_EDGE, ERROR, ACCENT, SUCCESS, PLATE, FRAME_INK, ON_DARK, inkTint } from '../../design/tokens';
import { useMorph } from '../../primitives/morph';
import { standsFrozen } from '../../primitives/surface/freeze';
import { useT } from '../../../i18n/context';
import { NoticeShelf, OVER_BROWSER_SHELF, ShelfFace, ShelfPill } from './NoticeShelf';

const TOAST_DURATION = 3000;
/** A toast offering a press stays longer, in its pill or on the shelf, so the press can still be reached. */
const ACTION_TOAST_DURATION = 6000;

/** Where the band stands, its places written in chrome px and converted to the toasts' own by `ratio`
 *  (`toast-band.ts:fromChromePx`): under the frame's top row, and under the greeting while it stands. */
const containerStyle = (ratio: number, upright: boolean, overWindow: boolean): CSSProperties => ({
  position: 'fixed',
  top: fromChromePx(TOAST_TOP, ratio),
  // Centred over the work: a docked panel owns a strip at one side of the window, and a notice about
  // what just happened on the map belongs over the map, upright between the frame's side margins.
  left: bandCentre(ratio, upright),
  transform: 'translateX(-50%)',
  // A toast about the map stands under a window; one a window's own work posted stands over it.
  zIndex: overWindow ? z.toast : z.notice,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: TOAST_GAP,
  pointerEvents: 'none',
});


interface ToastMessage {
  id: number;
  text: string;
  type: ToastType;
  count: number;
  /** Posted while a window stood, so it reports what was done in that window. */
  overWindow: boolean;
  action?: ToastAction;
}

function accentColor(type: ToastType): string {
  return type === 'error' ? ERROR
    : type === 'warning' ? ACCENT
    : SUCCESS;
}

const toastStyle: CSSProperties = {
  background: PLATE,
  color: FRAME_INK,
  ...roleFont('label'),
  // A toast wraps at `maxWidth`, so the leading is part of the token rather than the browser's.
  lineHeight: '150%',
  fontFamily: font.family,
  padding: '10px 18px',
  borderRadius: radii.card,
  // A card standing on the map meets it with the panel hairline and casts nothing (`tokens.ts`).
  border: PANEL_EDGE,
  boxShadow: 'none',
  maxWidth: 420,
  display: 'flex',
  alignItems: 'center',
  gap: 10,
};

// Colored status dot — carries the type while the text stays dark/legible.
const dotStyle = (type: ToastType): CSSProperties => ({
  width: 9,
  height: 9,
  borderRadius: '50%',
  background: accentColor(type),
  flexShrink: 0,
});

const actionStyle: CSSProperties = {
  border: 'none', margin: 0, background: inkTint(0.08), color: FRAME_INK, cursor: cursors.clickable,
  ...roleFont('action'), fontFamily: font.family, padding: '2px 12px', borderRadius: radii.pill, flex: 'none',
};

const badgeStyle = (type: ToastType): CSSProperties => ({
  background: accentColor(type),
  color: ON_DARK,
  ...roleFont('caption'),
  fontFamily: font.family,
  borderRadius: radii.pill,
  padding: '2px 6px',
  minWidth: 20,
  textAlign: 'center',
  lineHeight: '18px',
});

/** The toast's own face: card, status dot, text and repeat badge. No timers, no presence:
 *  `ToastContainer` plays it live and the Help Center's figure stands it still (the one motion
 *  here, the badge's pop, re-keys on the count, so a static count never moves). */
export function ToastFace({ text, type, count, action, onAction }: {
  text: string; type: ToastType; count: number;
  /** A press beside the text, which ends the toast. */
  action?: ToastAction; onAction?: () => void;
}) {
  return (
    <div data-testid="toast" style={toastStyle}>
      <span style={dotStyle(type)} />
      {text}
      {action && (
        <ActionButton interaction="action" fill={inkTint(0.08)} hoverFill={inkTint(0.14)} onClick={() => { action.run(); onAction?.(); }}
          style={{ ...actionStyle, pointerEvents: 'auto' }}>{action.label}</ActionButton>
      )}
      <RepeatBadge type={type} count={count} />
    </div>
  );
}

/** How often a notice was raised while it stood, once that is more than once; it pops as the count grows. */
function RepeatBadge({ type, count }: { type: ToastType; count: number }) {
  if (count <= 1) return null;
  return (
    <motion.span key={count} style={badgeStyle(type)} initial={{ scale: 1.4 }} animate={{ scale: 1 }} transition={framerMotion('surface.arrive')}>
      {count}
    </motion.span>
  );
}

let nextId = 0;

/** The most toasts the band shows at once. */
const BAND_MAX = 3;
/** The most notices that stand on the shelf at once: each is a row across the window, three lines tall upright. */
const SHELF_MAX = 2;

/** `list` cut to the band and the shelf. In the band the oldest plain toasts before the newest go
 *  first: one offering a press stays until it is pressed or expires, so the band may stand longer for
 *  it. On the shelf, which takes none of the band's room, the oldest notice goes first, one whose pill
 *  holds the focus (`held`) after the others. */
function withinBand(list: ToastMessage[], held: ReadonlySet<number>): ToastMessage[] {
  const out = [...list];
  while (out.filter((toast) => !toast.action?.shelf).length > BAND_MAX) {
    const plain = out.slice(0, -1).findIndex((toast) => !toast.action);
    if (plain < 0) break;
    out.splice(plain, 1);
  }
  const shelved = (): ToastMessage[] => out.filter((toast) => toast.action?.shelf);
  while (shelved().length > SHELF_MAX) {
    const before = shelved().slice(0, -1);
    out.splice(out.indexOf(before.find((toast) => !held.has(toast.id)) ?? before[0]!), 1);
  }
  return out;
}

export function ToastContainer() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  // The list as last set, read by the presenter, which schedules each toast's expiry outside the
  // state updater (an updater may run twice).
  const listRef = useRef<ToastMessage[]>([]);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  // The notices whose pill holds the page's focus: none of them leaves by itself.
  const heldRef = useRef<Set<number>>(new Set());

  const publish = useCallback((next: ToastMessage[]) => {
    const timers = timersRef.current;
    for (const [id, timer] of timers) {
      if (!next.some((toast) => toast.id === id)) { clearTimeout(timer); timers.delete(id); }
    }
    for (const id of heldRef.current) if (!next.some((toast) => toast.id === id)) heldRef.current.delete(id);
    listRef.current = next;
    setToasts(next);
  }, []);

  const expireAfter = useCallback((id: number, ms: number) => {
    const timers = timersRef.current;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      publish(listRef.current.filter((toast) => toast.id !== id));
    }, ms));
  }, [publish]);

  const addToast = useCallback((text: string, type: ToastType = 'error', action?: ToastAction) => {
    const prev = listRef.current;
    const s = useEditorStore.getState();
    const overWindow = anyModalOpen(s) || tourCardsStand(s);
    // A toast offering a press in the band stands alone, so each keeps its own press, as each deleted
    // blueprint keeps its Undo. A notice on the shelf raised again is the one notice, whose answer does
    // the same whichever time raised it: it stands once, counted, with the newest answer.
    const repeats = (toast: ToastMessage): boolean => toast.text === text && toast.type === type
      && (action ? !!action.shelf && !!toast.action?.shelf && toast.action.label === action.label : !toast.action);
    const existing = action && !action.shelf ? undefined : prev.find(repeats);
    const id = existing?.id ?? nextId++;
    if (!heldRef.current.has(id)) expireAfter(id, action ? ACTION_TOAST_DURATION : TOAST_DURATION);
    publish(existing
      ? prev.map((toast) => (toast.id !== id ? toast
        : { ...toast, count: toast.count + 1, overWindow: toast.overWindow || overWindow, ...(action ? { action } : null) }))
      : withinBand([...prev, { id, text, type, count: 1, overWindow, ...(action ? { action } : null) }], heldRef.current));
  }, [publish, expireAfter]);

  useEffect(() => setToastPresenter(addToast), [addToast]);
  useEffect(() => {
    const timers = timersRef.current;
    return () => { for (const timer of timers.values()) clearTimeout(timer); timers.clear(); };
  }, []);

  // The band reads the scale and the window only while it holds a toast or plays the last one out.
  const [banded, setBanded] = useState(false);
  if (toasts.length > 0 && !banded) setBanded(true);
  const emptied = useCallback(() => setBanded(false), []);
  const dismiss = useCallback((id: number) => publish(listRef.current.filter((toast) => toast.id !== id)), [publish]);
  // A notice whose pill holds the page's focus stays, and leaves its full time after the focus left it.
  const hold = useCallback((id: number, held: boolean) => {
    heldRef.current.delete(id);
    if (!listRef.current.some((toast) => toast.id === id)) return;
    if (held) { heldRef.current.add(id); clearTimeout(timersRef.current.get(id)); timersRef.current.delete(id); } else expireAfter(id, ACTION_TOAST_DURATION);
  }, [expireAfter]);
  return banded ? <ToastBand toasts={toasts} onEmptied={emptied} onDismiss={dismiss} onHold={hold} /> : null;
}

function ToastBand({ toasts, onEmptied, onDismiss, onHold }: {
  toasts: ToastMessage[]; onEmptied: () => void; onDismiss: (id: number) => void; onHold: (id: number, held: boolean) => void;
}) {
  // Touch mode draws the refusals at the band's zoom (`NoticeBar.tsx:useNoticeZoom`). From `left: 50%`
  // a lifted card would only have the half window to its right, so it is held at its words' width
  // and never past the window less a docked panel's strip and the side margins: upright, the
  // frame's own, which the greeting keeps as well (`toast-band.ts:bandMaxWidth`).
  const layer = useChromeLayer({ control: NOTICE_CONTROL });
  const zoom = useNoticeZoom();
  const ratio = useGlidingChromeScale() / zoom;
  const viewportW = useViewportSize().w;
  const upright = useLayoutShape() === 'portrait';
  const lifted: CSSProperties | null = ratio === 1 ? null : {
    width: 'max-content',
    maxWidth: bandMaxWidth(viewportW, zoom, ratio, upright),
  };
  // Upright the greeting and the dev-build notice stand under the band, so it tells them how far its
  // toasts reach, a leaving one included, in its own px, which are theirs.
  const [band, depth] = useObservedHeight();
  useRootCssVars(upright ? { [TOAST_BAND_DEPTH_VAR]: `${depth}px` } : {});
  // The band stays mounted until the last toast's exit has played (`onExitComplete`), since
  // unmounting it would tear down <AnimatePresence> mid-exit; empty, it is inert (pointerEvents: none).
  const morph = useMorph('toasts');
  const t = useT();
  // A notice whose press leads out of the work stands on the shelf at the window's lower edge, its
  // press beside one that puts it away; the band keeps the rest.
  const banded = toasts.filter((toast) => !toast.action?.shelf);
  const shelved = toasts.filter((toast) => toast.action?.shelf).map((toast) => ({
    id: toast.id,
    role: toast.type === 'error' ? 'alert' as const : 'status' as const,
    onHeld: (held: boolean) => onHold(toast.id, held),
    face: (
      <ShelfFace data-testid="shelf-notice" type={toast.type} text={toast.text} badge={<RepeatBadge type={toast.type} count={toast.count} />} changes={toast.count}>
        <ShelfPill answer style={upright ? { flex: '1 1 0' } : undefined} onClick={() => { toast.action!.run(); onDismiss(toast.id); }}>{toast.action!.label}</ShelfPill>
        <ShelfPill style={upright ? { flex: '1 1 0' } : undefined} onClick={() => onDismiss(toast.id)}>{t('notice.shelf_dismiss')}</ShelfPill>
      </ShelfFace>
    ),
  }));
  // The band and the shelf play their last notices out apart, so the band is done once neither has
  // one leaving: a notice gone from a list is leaving until that list's exits have played.
  const leaving = useRef({ band: false, shelf: false });
  const stood = useRef<Record<'band' | 'shelf', number[]>>({ band: [], shelf: [] });
  const stands = { band: banded.map((toast) => toast.id), shelf: shelved.map((item) => item.id) };
  for (const place of ['band', 'shelf'] as const) {
    if (stood.current[place].some((id) => !stands[place].includes(id))) leaving.current[place] = true;
  }
  stood.current = stands;
  const emptied = (place: 'band' | 'shelf') => () => {
    leaving.current[place] = false;
    if (toasts.length === 0 && !leaving.current.band && !leaving.current.shelf) onEmptied();
  };
  return (
    <>
    <NoticeShelf items={shelved} over={OVER_BROWSER_SHELF} overWindow={toasts.some((toast) => toast.action?.shelf && toast.overWindow)} onEmptied={emptied('shelf')} />
    <div ref={band} data-testid="toast-band" {...standsFrozen(true)} {...morph} style={{ ...layer, ...containerStyle(ratio, upright, banded.some((toast) => toast.overWindow)), ...lifted }}>
      <AnimatePresence onExitComplete={emptied('band')}>
        {banded.map((toast) => (
          <motion.div
            key={toast.id}
            // A toast leaves by itself, so it is announced as it arrives: a refusal interrupts, the rest
            // wait their turn. The role stands here, not on the face, which a Help figure stands still.
            role={toast.type === 'error' ? 'alert' : 'status'}
            initial={{ opacity: 0, y: -20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            // Exit uses its own non-bouncy ease so the toast slides out cleanly
            // instead of springing (the per-variant transition wins over the
            // component-level bouncy spring used for the entrance).
            exit={{ opacity: 0, y: -10, scale: 0.95, transition: framerMotion('notice.leave') }}
            transition={framerMotion('surface.pop')}
          >
            <ToastFace text={toast.text} type={toast.type} count={toast.count}
              {...(toast.action ? { action: toast.action, onAction: () => onDismiss(toast.id) } : {})} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
    </>
  );
}
