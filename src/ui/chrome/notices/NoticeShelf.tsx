/*
 * The shelf a notice with an answer stands on: a dark plate across the window's lower edge, in the
 * family of the welcome-back offer, with the notice's words on it and real pills for its answers.
 * Upright it stands on the bar, or on the panel open on it, and its plate runs on down to the window's
 * foot under them, so the mode tiles stand on it as they stand on the bar's own panel. It draws at
 * the notices' zoom (`NoticeBar.tsx:useNoticeZoom`), so its pills reach a fingertip in touch mode.
 */
import { forwardRef, useLayoutEffect, useRef, type CSSProperties, type FocusEvent, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from 'framer-motion';
import { easingCss, presence, seconds } from '../../design/motion';
import { useLayoutShape } from '../../design/input-mode';
import { useGlidingChromeScale } from '../../design/scale';
import { cursors, font, radii, z } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { ACTIVE, DARK_PLATE, ERROR, ACCENT, SUCCESS, ON_DARK, PLATE, PLATE_INK } from '../../design/tokens';
import { ActionButton, type ActionButtonProps } from '../../primitives/controls/ActionButton';
import { ActionLink, type ActionLinkProps } from '../../primitives/controls/ActionLink';
import { useSizeGlide } from '../../primitives/motion/use-size-glide';
import { useObservedHeight } from '../../primitives/render/use-observed-size';
import { useRootCssVars } from '../../primitives/render/use-root-css-vars';
import { useAway } from '../../primitives/surface/away';
import { useChromeLayer } from '../../primitives/surface/chrome-layer';
import { standsFrozen } from '../../primitives/surface/freeze';
import type { ToastType } from '../../../platform/channels/toast-bus';
import { NOTICE_CONTROL, useNoticeZoom } from './NoticeBar';
import { BROWSER_SHELF_DEPTH_VAR, LOWER_REACH_GLIDE_VAR, LOWER_REACH_VAR, fromChromePx } from './toast-band';

/** A pill's height on the shelf, in the shelf's css px. */
const PILL_HEIGHT = 40;
/** How far a shelf travels as it arrives from the lower edge and as it leaves, in its css px. */
const TRAVEL = 16;

/** The plate takes a tap on itself, so nothing under it hears one; the layer around it takes none. */
const plate: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 20, boxSizing: 'border-box', width: '100%', pointerEvents: 'auto',
  padding: '14px 24px', background: DARK_PLATE, color: ON_DARK, fontFamily: font.family, ...roleFont('label'), lineHeight: '150%',
};
/** The plate held upright: its parts one under another. */
const plateUpright: CSSProperties = { flexDirection: 'column', alignItems: 'stretch', gap: 12, padding: '14px 16px' };
/** The upper corners of what stands on an upright shelf, as round as a card's, in its css px. */
const UPRIGHT_CORNER = radii.card;
/** How far a piece of the plate runs on up behind the shelf's foot, in its css px. Under the layer's
 *  zoom the two edges meet on a fraction of a px, and a row drawn between them shows the map: seen
 *  headless in Chromium, after a notice arrived and after one came down into a folded one's place. */
const PLATE_LAP = 2;
const pill: CSSProperties = {
  flex: 'none', margin: 0, border: 'none', height: PILL_HEIGHT, padding: '0 20px', borderRadius: radii.pill, color: PLATE_INK,
  fontFamily: font.family, ...roleFont('action'), whiteSpace: 'nowrap', cursor: cursors.clickable, textDecoration: 'none',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', pointerEvents: 'auto',
};
const dot = (type: ToastType): CSSProperties => ({
  width: 9, height: 9, borderRadius: '50%', flex: 'none', marginTop: 6,
  background: type === 'error' ? ERROR : type === 'warning' ? ACCENT : SUCCESS,
});

/** A pill on the shelf: the notice's own answer in the active yellow, any other in the one cream. */
export const ShelfPill = forwardRef<HTMLButtonElement, ActionButtonProps & { answer?: boolean }>(function ShelfPill({ answer = false, style, ...props }, ref) {
  return <ActionButton ref={ref} interaction="action" {...props} style={{ ...pill, background: answer ? ACTIVE : PLATE, ...style }} />;
});

/** A link drawn as a cream pill on the shelf, answering a hover and a press as a pill does. */
export function ShelfLink({ style, ...props }: ActionLinkProps) {
  return <ActionLink target="_blank" rel="noopener noreferrer" {...props} style={{ ...pill, background: PLATE, ...style }} />;
}

/** The shelf's face: the notice's words on the dark plate, a status dot or a title leading them, and
 *  its pills. Upright the pills share the plate's width in rows. No timers and no presence. `badge`
 *  stands after the words, and `changes` says when what stands there is different: on a wide window
 *  the words' block then eases to its new width, so the words and the pills, centred as one, travel
 *  to their new places. */
export function ShelfFace({ type, title, text, badge, changes, children, ...rest }: {
  /** The dot that leads a toast's words; a notice with a title has none. */
  type?: ToastType;
  title?: string;
  text: string;
  badge?: ReactNode;
  changes?: unknown;
  /** The pills, the notice's own answer last on a wide window and first upright. */
  children: ReactNode;
  'data-testid'?: string;
}) {
  const upright = useLayoutShape() === 'portrait';
  const words = useSizeGlide<HTMLDivElement>({ change: changes, axis: 'width', motionId: 'notice.resize', disabled: upright });
  return (
    <div {...rest} style={{ ...plate, ...(upright ? plateUpright : null) }}>
      <div ref={words.ref} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0, flex: '0 1 auto', ...(words.gliding ? { overflow: 'hidden' } : null) }}>
        {type ? <span style={dot(type)} /> : null}
        {/* While the block travels its words keep their line: the block's edge, not a wrap, shows what arrives. */}
        <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, ...(words.gliding ? { flex: 'none' } : null) }}>
          {title ? <span style={{ ...roleFont('chip') }}>{title}</span> : null}
          <span>{text}</span>
        </span>
        {/* A badge is taller than the words' line; it takes none of the row's height, so its arrival moves nothing. */}
        {badge ? <span style={{ display: 'inline-flex', flex: 'none', marginBlock: -2 }}>{badge}</span> : null}
      </div>
      <div data-shelf-pills style={{ display: 'flex', flexWrap: 'wrap', gap: 8, flex: 'none' }}>{children}</div>
    </div>
  );
}

/**
 * A shelf's hold on the page's focus. While one of its pills holds the focus, `onHeld` hears it, so
 * the notice does not leave by itself under the key that would press it. As the notice starts to
 * leave holding the focus, the focus goes back to whatever held it before the shelf took it, if that
 * still stands and takes it, and is let go otherwise: an engine without `inert` leaves the focus on a
 * pill that was put away under it (`platform/build/engine-polyfills.ts`), where a key would press the
 * answer again.
 */
function useShelfFocus(onHeld?: (held: boolean) => void): {
  ref: RefObject<HTMLDivElement>; onFocusCapture: (event: FocusEvent) => void; onBlurCapture: (event: FocusEvent) => void;
} {
  const ref = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const present = useIsPresent();
  // A layout effect runs before the page drops the focus of a node just made inert, so it can still be read there.
  useLayoutEffect(() => {
    const within = (): HTMLElement | null => {
      const active = document.activeElement;
      return !present && active instanceof HTMLElement && ref.current?.contains(active) ? active : null;
    };
    if (within() && before.current?.isConnected) before.current.focus({ preventScroll: true });
    within()?.blur();
  }, [present]);
  const outside = (node: EventTarget | null): boolean => !(node instanceof Node && ref.current?.contains(node));
  return {
    ref,
    onFocusCapture: (event) => {
      if (!outside(event.relatedTarget)) return;
      if (event.relatedTarget instanceof HTMLElement) before.current = event.relatedTarget;
      onHeld?.(true);
    },
    onBlurCapture: (event) => { if (outside(event.relatedTarget)) onHeld?.(false); },
  };
}

/**
 * Folds `ref`'s box down to nothing over the notice's leave, so whatever stands over it comes down with
 * it as it fades. A Web Animation: it reads the height in the notice's own px, which the layer's zoom
 * does not touch, and writes no inline style. Under reduced motion the notice is gone at once.
 */
function useFoldOnLeave(ref: RefObject<HTMLElement>, leaving: boolean): void {
  const reduced = useReducedMotionConfig();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!leaving || reduced || !el || typeof el.animate !== 'function') return undefined;
    const fold = el.animate([{ height: `${el.offsetHeight}px` }, { height: '0px' }], {
      duration: seconds('notice.leave') * 1000, easing: easingCss('notice.leave'), fill: 'forwards',
    });
    return () => fold.cancel();
  }, [ref, leaving, reduced]);
}

/** One notice standing on the lower edge, put away from the first frame of its leave; `role` says how
 *  it is announced. It arrives rising from the edge and leaves fading as it folds down to it. Under
 *  reduced motion it steps to its state. */
function Standing({ id, role, onHeld, children }: { id: number | string; role: 'alert' | 'status'; onHeld?: (held: boolean) => void; children: ReactNode }) {
  const focus = useShelfFocus(onHeld);
  const reduced = useReducedMotionConfig();
  const leaving = !useIsPresent();
  useFoldOnLeave(focus.ref, leaving);
  return (
    <motion.div key={id} {...focus} {...useAway()} role={role} style={leaving ? { overflow: 'hidden' } : undefined}
      {...presence('notice.arrive', { opacity: 0, y: TRAVEL }, { exit: { opacity: 0 }, leave: 'notice.leave', reduced })}>
      {children}
    </motion.div>
  );
}

/** A piece of the plate that runs on past an upright shelf, arriving and leaving with its notices. It
 *  takes a tap as the plate does, and fades on its own rung, which a shared fading parent would take from it. */
function PlatePiece({ style }: { style: CSSProperties }) {
  const reduced = useReducedMotionConfig();
  return <motion.div aria-hidden {...useAway()} {...presence('notice.arrive', { opacity: 0 }, { leave: 'notice.leave', reduced })} style={style} />;
}

/** The lower edge as a place: `items` stand on it one over another, the newest highest, each announced
 *  as it arrives. `over` is a CSS length in the shelf's own px that it stands above (another notice
 *  holding the edge). Its layer takes no pointer; each notice's plate takes its own. */
export function NoticeShelf({ items, over = '0px', overWindow = false, onEmptied, depthVar, 'data-testid': testId = 'notice-shelf' }: {
  /** `onHeld` hears the notice's pills take the page's focus and let it go. */
  items: readonly { id: number | string; role: 'alert' | 'status'; face: ReactNode; onHeld?: (held: boolean) => void }[];
  over?: string;
  /** Stands over a window, as a toast about what was done in one does (`Toast.tsx`). */
  overWindow?: boolean;
  onEmptied?: () => void;
  /** A root custom property that takes the height the shelf's notices stand to, in its own px. */
  depthVar?: string;
  'data-testid'?: string;
}) {
  const layer = useChromeLayer({ control: NOTICE_CONTROL });
  const zoom = useNoticeZoom();
  const ratio = useGlidingChromeScale() / zoom;
  const [stack, depth] = useObservedHeight();
  useRootCssVars(depthVar ? { [depthVar]: `${depth}px` } : {});
  const upright = useLayoutShape() === 'portrait';
  const reach = fromChromePx(`var(${LOWER_REACH_VAR}, 0px)`, ratio);
  const rung = overWindow ? z.toast : z.notice;
  // What stands on the bar rides its edge on the bar's own glide, which the frame names where a change
  // of the edge glides: each piece by the one property the edge moves, and by nothing else it follows.
  const rides = (property: 'bottom' | 'height'): CSSProperties => ({ transition: `var(${LOWER_REACH_GLIDE_VAR})`, transitionProperty: property });
  const strip: CSSProperties = { ...layer, position: 'fixed', left: 0, right: 0, background: DARK_PLATE, pointerEvents: 'auto' };
  return (
    <>
      {/* Upright the plate runs on past the shelf: to the window's foot under the bar and its panel, whose
          round corners show it, and over another shelf into that one's round corners, following that
          shelf frame by frame as it folds away. */}
      <AnimatePresence>
        {items.length > 0 && upright && [
          <PlatePiece key="foot" style={{ ...strip, bottom: 0, height: `calc(${reach} + ${PLATE_LAP}px)`, ...rides('height'), zIndex: z.shelfPlate }} />,
          <PlatePiece key="seam" style={{
            ...strip, bottom: `calc(${reach})`, marginBottom: `calc(${over} - min(${UPRIGHT_CORNER}px, ${over}))`,
            height: `calc(min(${UPRIGHT_CORNER}px, ${over}) + min(${PLATE_LAP}px, ${over}))`,
            ...rides('bottom'), zIndex: rung,
          }} />,
        ]}
      </AnimatePresence>
      <div ref={stack} data-testid={testId} {...standsFrozen(true)}
        style={{
          // The reach is the bar's and glides with it; what it stands over folds away by itself, frame by frame.
          ...layer, position: 'fixed', left: 0, right: 0, bottom: `calc(${reach})`, marginBottom: over, ...rides('bottom'),
          zIndex: rung, pointerEvents: 'none', display: 'flex', flexDirection: 'column-reverse',
          ...(upright ? { borderRadius: `${UPRIGHT_CORNER}px ${UPRIGHT_CORNER}px 0 0`, overflow: 'hidden' } : null),
        }}>
        <AnimatePresence onExitComplete={() => { if (items.length === 0) onEmptied?.(); }}>
          {items.map(({ id, role, face, onHeld }) => <Standing key={id} id={id} role={role} {...(onHeld ? { onHeld } : null)}>{face}</Standing>)}
        </AnimatePresence>
      </div>
    </>
  );
}

/** How far over the lower edge the notices that are not the browser's stand: over the browser notice. */
export const OVER_BROWSER_SHELF = `var(${BROWSER_SHELF_DEPTH_VAR}, 0px)`;
