import { useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { font, radii, shadows, z } from '../../design/styles';
import { presence } from '../../design/motion';
import { roleFont } from '../../design/text-weight';
import { skin } from '../../design/window-skin';
import { TOUCH_TARGET } from '../../design/scale';
import { useUiPreview } from '../../design/preview';
import { useChromeLift } from '../surface/chrome-layer';
import { useFloatingPosition } from '../surface/use-floating-position';
import { CalloutOutline } from './CalloutOutline';
import { arrowInset, calloutArrow } from './callout-shape';
import { ShapeEdge, isWebKitEngine } from '../../design/shape-edge';

/** The air between a bubble and its control, in the bubble's px. */
const GAP = 8;

/** The arrow at the bubble's size, and the least distance its aim keeps from either end of the edge. */
const ARROW = calloutArrow(0.62);
const ARROW_INSET = arrowInset(radii.md, ARROW);

/** The plate is drawn by `CalloutOutline`; the clear border keeps the box the edge's width. */
const face: CSSProperties = {
  color: skin.ink, border: '1px solid transparent', padding: '4px 10px', fontFamily: font.family, ...roleFont('label'),
  whiteSpace: 'nowrap', pointerEvents: 'none', isolation: 'isolate', minWidth: 2 * ARROW_INSET, textAlign: 'center',
};

const bubble: CSSProperties = { ...face, position: 'absolute', left: '50%' };

/** The word stands over the plate, which a map edge draws as a positioned layer. */
const WORD: CSSProperties = { position: 'relative' };

/** How a bubble's plate is edged: as a window's float, a line and a shadow, or as the map's chrome
 *  it hangs from, the map's hairline and no shadow (`ShapeEdge`). */
export type BubbleEdge = 'float' | 'map';

function Plate({ above, at, edge }: { above: boolean; at: number | 'centre'; edge: BubbleEdge }) {
  const aim = { side: above ? 'down' as const : 'up' as const, at };
  if (edge === 'map') {
    return (
      <ShapeEdge style={{ position: 'absolute', inset: 0 }}>
        <CalloutOutline aim={aim} radius={radii.md} arrow={ARROW} fill={skin.plate} scale={isWebKitEngine() ? 2 : 1} />
      </ShapeEdge>
    );
  }
  return <CalloutOutline aim={aim} radius={radii.md} arrow={ARROW} fill={skin.plate} stroke={skin.line} filter={shadows.floatDrop} />;
}

/**
 * A short word hung from a control: above it (`side="above"`, arrow down) or below it. Place it
 * inside a positioned element around the control that does not clip. `announce` makes it a polite
 * status, for a word that reports what just happened; without it the bubble is hidden from
 * assistive technology, for a word the control's own label already says. Centring rides Framer's
 * `x`, so the element carries no CSS transform of its own.
 */
export function ControlBubble({ show, side, announce = false, edge = 'float', style, children }: {
  show: boolean;
  side: 'above' | 'below';
  announce?: boolean;
  edge?: BubbleEdge;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const above = side === 'above';
  const travel = above ? 6 : -6;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="control-bubble"
          {...(announce ? { role: 'status', 'aria-live': 'polite' as const } : { 'aria-hidden': true })}
          style={{ ...bubble, ...(above ? { bottom: '100%', marginBottom: GAP } : { top: '100%', marginTop: GAP }), ...style }}
          {...presence('surface.arrive', { opacity: 0, y: travel, scale: 0.9 }, { hold: { x: '-50%' }, leave: 'surface.leave' })}
        >
          <Plate above={above} at="centre" edge={edge} />
          <span style={WORD}>{children}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const layer: CSSProperties = { position: 'fixed', inset: 0, zIndex: z.heldName, pointerEvents: 'none' };

/**
 * The same word hung from `anchor` on the window's floating layer rather than inside the control, so
 * no clipping or scrolling ancestor cuts it. It is placed by `useFloatingPosition` on `side` where
 * that side has room, and draws at the chrome's touch lift on the `heldName` rung, above any window
 * that holds the control. A pictured subtree hangs it in place.
 */
export function FloatingControlBubble({ show, side, anchor, edge = 'float', children }: {
  show: boolean;
  side: 'above' | 'below';
  anchor: RefObject<HTMLElement | null>;
  edge?: BubbleEdge;
  children: ReactNode;
}) {
  const { zoom, weights } = useChromeLift(TOUCH_TARGET);
  const pictured = useUiPreview();
  const { ref, piece, placement, style } = useFloatingPosition({ open: show && !pictured, anchor, zoom, gap: GAP, align: 'center', prefer: side, arrow: { inset: ARROW_INSET } });
  // The full-window layer stands only while the bubble shows or leaves.
  const [present, setPresent] = useState(show);
  if (show && !present) setPresent(true);
  if (pictured || typeof document === 'undefined') return <ControlBubble show={show} side={side} edge={edge}>{children}</ControlBubble>;
  if (!present) return null;
  const above = placement ? placement.above : side === 'above';
  return createPortal(
    <div style={{ ...layer, zoom, ...weights }}>
      <AnimatePresence onExitComplete={() => setPresent(false)}>
        {show && (
          <motion.div
            key="control-bubble"
            ref={ref}
            {...piece}
            aria-hidden
            // A long word wraps within the window's width rather than running off it; the arrow stands
            // outside the box, so the box never clips.
            style={{ ...face, whiteSpace: 'normal', overflowWrap: 'break-word', ...style, overflowY: 'visible' }}
            {...presence('surface.arrive', { opacity: 0, y: above ? 6 : -6, scale: 0.9 }, { leave: 'surface.leave' })}
          >
            <Plate above={above} at={placement ? placement.aim : 'centre'} edge={edge} />
            <span style={WORD}>{children}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
