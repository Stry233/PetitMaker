/**
 * A speech bubble hung from a shell control, its arrow on the control. The line is the action; the
 * round button closes it and carries the five-second clock; a press anywhere else closes it too,
 * and with `anchorPresses` a press on the control itself acts rather than only closing it.
 */
import { Fragment, useMemo, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { timedHint } from '../timed-hint';
import { cursors, font, z, radii } from '../../design/styles';
import { presence } from '../../design/motion';
import { roleFont } from '../../design/text-weight';
import { INSET, PANEL_EDGE_COLOR, PANEL_EDGE_WIDTH, PLATE, PLATE_INK } from '../../design/tokens';
import { TOUCH_TARGET } from '../../design/scale';
import { TimedButton } from '../../primitives/controls/TimedButton';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { KeyCap, type KeyRun } from '../../primitives/marks/KeyCap';
import { CloseIcon } from '../../primitives/marks/line-glyphs';
import { TouchReach } from '../../primitives/controls/TouchReach';
import { useReveal } from '../../primitives/callout/use-reveal';
import { useChromeLayer, useChromeLayerZoom } from '../../primitives/surface/chrome-layer';
import { useFloatingPosition } from '../../primitives/surface/use-floating-position';
import { CalloutOutline } from '../../primitives/callout/CalloutOutline';
import { arrowInset, calloutArrow } from '../../primitives/callout/callout-shape';
import { useSurfaceScope } from '../../primitives/surface/surface-scope';
import { tourTargetSelector, type TourTargetId } from '../tour/steps';

/** Air between the anchor and the bubble, as a share of the anchor's height so it scales with the control. */
const BUBBLE_GAP_SHARE = 0.45;
/** Seconds the bubble stands before its clock closes it; the clock holds while a pointer is on it. */
const BUBBLE_SECONDS = 5;
const ARROW = calloutArrow();
const ARROW_INSET = arrowInset(radii.card, ARROW);
const CLOSE = 28;
/** The close's cross, in css px: the set's cross spans half its box. */
const CROSS = 16;

const card: CSSProperties = {
  position: 'fixed',
  zIndex: z.notice,
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  maxWidth: 'min(88vw, 360px)',
  padding: '12px 18px 12px 12px',
  // The plate and its edge are the `CalloutOutline`; the clear border keeps the box the edge's width.
  border: `${PANEL_EDGE_WIDTH}px solid transparent`,
  color: PLATE_INK,
  fontFamily: font.family,
  ...roleFont('body'),
  lineHeight: 1.4,
};

const close: CSSProperties = {
  flex: '0 0 auto',
  width: CLOSE,
  height: CLOSE,
  padding: 0,
  border: 'none',
  borderRadius: '50%',
  background: INSET,
  color: PLATE_INK,
  display: 'grid',
  placeItems: 'center',
  cursor: cursors.clickable,
};

const line: CSSProperties = {
  position: 'relative',
  border: 'none',
  background: 'transparent',
  padding: 0,
  textAlign: 'left',
  color: 'inherit',
  font: 'inherit',
  lineHeight: 'inherit',
  cursor: cursors.clickable,
};

/** A run of keys stays on one line, its caps level with the words. */
const keyRun: CSSProperties = { whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 3, verticalAlign: 'middle' };

/** `**word**` runs render in bold, so each locale marks its own key word; a run that `keys` names
 *  is drawn as those keys' caps instead. */
function emphasize(text: string, keys: Readonly<Record<string, KeyRun>>): ReactNode[] {
  return text.split('**').map((run, i) => {
    if (i % 2 === 0) return run;
    const named = keys[run];
    if (!named) return <b key={i}>{run}</b>;
    return (
      <span key={i} style={keyRun}>
        {named.map((combo, k) => (
          <Fragment key={k}>
            {combo.map((label, j) => <Fragment key={j}>{j > 0 ? '+' : null}<KeyCap label={label} /></Fragment>)}
          </Fragment>
        ))}
      </span>
    );
  });
}

const NO_KEYS: Readonly<Record<string, KeyRun>> = {};

interface SpeechBubbleProps {
  anchor: TourTargetId;
  text: string;
  /** The marked runs of `text` that are keys, by the run's own text, drawn as caps. */
  keys?: Readonly<Record<string, KeyRun>>;
  onAct: () => void;
  onClose: () => void;
  /** The side it opens on while that side holds it; a control at the window's foot asks for above. */
  prefer?: 'above' | 'below';
  /** A press on the anchor goes on to the anchor, as the bubble's own line would. */
  anchorPresses?: boolean;
  /** An attribute marking what a press outside the bubble reaches (`useSurfaceScope`'s `passOn`):
   *  the bubble tells of that press, so it must not cost it. */
  passOn?: string;
}

export function SpeechBubble({ anchor, text, keys = NO_KEYS, onAct, onClose, prefer = 'below', anchorPresses = false, passOn }: SpeechBubbleProps) {
  const t = useT();
  // Touch mode draws the bubble at least at its own size: its words at their role's size, and its
  // close a fingertip's reach through `TouchReach`.
  const layer = useChromeLayer({ control: TOUCH_TARGET });
  const zoom = useChromeLayerZoom(TOUCH_TARGET);
  // A hold pauses the countdown; the press still lands.
  const { shown: reading, bind: readingBind } = useReveal({ keepsClick: true });
  // The anchor is the tour target, looked up afresh at every read: the corner may redraw it.
  const target = useMemo(() => ({ get current() { return document.querySelector<HTMLElement>(tourTargetSelector(anchor)); } }), [anchor]);
  // Right-aligned under the anchor with the arrow on its centre, followed every frame while up: the
  // frame moves its corner as fonts, notices and layout settle, and the bubble lives five seconds.
  // The bubble moves along so its arrow stands on its straight edge, aimed at the anchor's centre.
  const floating = useFloatingPosition({ open: true, anchor: target, zoom, align: 'end', prefer, gap: (r) => r.height * BUBBLE_GAP_SHARE / zoom, arrow: { inset: ARROW_INSET } });

  // A press anywhere else means the visitor is working: it puts the bubble away, and in touch mode
  // still lands where it was aimed.
  useSurfaceScope({ open: !!floating.placement, root: floating.ref, onClose, outside: 'notice', ...(anchorPresses ? { trigger: target } : {}), ...(passOn ? { passOn } : {}) });

  // The root stands from the first render, hidden until placed: a motion child that first appears
  // under a presence already departed never animates out.
  return (
    <motion.div
      ref={floating.ref}
      {...floating.piece}
      role="status"
      data-testid="speech-bubble"
      style={{ ...layer, ...floating.style, ...card, boxSizing: 'content-box', maxHeight: 'none', overflowY: 'visible', visibility: floating.placement ? undefined : 'hidden' }}
      {...presence('surface.arrive', { opacity: 0, y: -8 }, { exit: { opacity: 0, y: -6 } })}
      {...readingBind}
    >
      <CalloutOutline aim={{ side: floating.placement?.above ? 'down' : 'up', at: floating.placement?.aim ?? 'centre' }}
        radius={radii.card} arrow={ARROW} fill={PLATE} stroke={PANEL_EDGE_COLOR} strokeWidth={PANEL_EDGE_WIDTH} />
      <TimedButton after={BUBBLE_SECONDS} hint={timedHint(t, BUBBLE_SECONDS)} paused={reading} style={close} onPress={onClose} aria-label={t('hint.close')} pressMotion={false}>
        <CloseIcon size={CROSS} />
        {/* The close and the line stand side by side, so each grows away from the other. */}
        <TouchReach w={CLOSE} h={CLOSE} zoom={zoom} sides={{ right: false }} />
      </TimedButton>
      <ActionButton interaction="row" style={line} onClick={() => { onAct(); onClose(); }}>
        {emphasize(text, keys)}
        <TouchReach zoom={zoom} sides={{ left: false }} />
      </ActionButton>
    </motion.div>
  );
}
