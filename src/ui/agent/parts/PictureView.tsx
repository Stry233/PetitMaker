/*
 * The panel's one way to show a picture large: over a dim in the window's middle, grown out of the
 * thumbnail it was pressed on (in the field or in a job's record) and gone back there as it closes,
 * which a press anywhere, Escape or the back key does. The focus comes back to the control that opened it.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { framerMotion } from '../../design/motion';
import { OVERLAY_DIM } from '../../design/tokens';
import { SCREEN_EDGES, cursors, z } from '../../design/styles';
import { visualRect } from '../../design/visual-rect';
import { useAway } from '../../primitives/surface/away';
import { routeSurfaceKeyDown, useSurfaceScope } from '../../primitives/surface/surface-scope';

/** The share of the window's width and height the picture may take. */
const FILL = 0.86;

type Box = { left: number; top: number; width: number; height: number };

/** The largest box of the picture's proportions that fits the window's share, in its middle. */
function fitted(ratio: number): Box {
  const [roomW, roomH] = [window.innerWidth * FILL, window.innerHeight * FILL];
  const width = Math.min(roomW, roomH * ratio);
  const height = width / ratio;
  return { left: (window.innerWidth - width) / 2, top: (window.innerHeight - height) / 2, width, height };
}

type Place = Box & { borderRadius: number };

/** The corner of a box whose own corner was not given: the field's cut of its shorter side. */
const cutRadius = (box: Box): number => Math.round(Math.min(box.width, box.height) / 4.5);

/** Where the thumbnail stands now and its corner, in the body's px, which carry no zoom; null once it has gone.
 *  `radius` is the thumbnail's own corner in its own px, scaled here by the zoom it stands under. */
function placeOf(from: () => HTMLElement | null, radius: number | undefined): Place | null {
  const el = from();
  if (!el || !el.isConnected) return null;
  const r = visualRect(el);
  if (r.width <= 0) return null;
  const box = { left: r.left, top: r.top, width: r.width, height: r.height };
  const scale = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1;
  return { ...box, borderRadius: radius === undefined ? cutRadius(box) : radius * scale };
}

const LAYER: CSSProperties = { position: 'fixed', ...SCREEN_EDGES, zIndex: z.overlay, cursor: cursors.clickable, outline: 'none' };

function Shown({ src, label, ratio, from, radius, onClose }: {
  src: string; label: string; ratio: number; from: () => HTMLElement | null; radius: number | undefined; onClose(): void;
}) {
  const reduced = useReducedMotionConfig() === true;
  const root = useRef<HTMLDivElement>(null);
  useSurfaceScope({ open: true, root, onClose, focus: 'contain', outside: true });
  const away = useAway();
  const large = fitted(ratio);
  const place = placeOf(from, radius);
  const start = place ?? { ...large, borderRadius: cutRadius(large) };
  const transition = framerMotion('panel.picture.enlarge', reduced);
  return (
    <motion.div
      ref={root} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-testid="picture-view" {...away}
      style={LAYER} onKeyDown={routeSurfaceKeyDown} onClick={onClose}
    >
      <motion.div aria-hidden style={{ position: 'absolute', inset: 0, background: OVERLAY_DIM }}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={transition} />
      <motion.img
        src={src} alt={label} draggable={false}
        style={{ position: 'absolute', objectFit: 'cover', display: 'block' }}
        initial={start} animate={{ ...large, borderRadius: 12 }}
        // It goes back to its place as it leaves, or fades where it is once that place has gone.
        exit={place ?? { opacity: 0 }}
        transition={transition}
      />
    </motion.div>
  );
}

/**
 * The picture `shown` names large, while it is not null; `from` finds the thumbnail it was pressed on, which
 * the picture grows out of and goes back into, and `radius` is that thumbnail's corner where it is not the field's cut.
 */
export function PictureView({ shown, onClose }: {
  shown: { src: string; label: string; from: () => HTMLElement | null; radius?: number } | null;
  onClose(): void;
}) {
  // The picture's own proportions, read once it has loaded; a square until then.
  const [ratio, setRatio] = useState<{ src: string; ratio: number } | null>(null);
  useLayoutEffect(() => {
    if (!shown || ratio?.src === shown.src) return;
    const img = new Image();
    img.onload = () => { if (img.naturalWidth > 0) setRatio({ src: shown.src, ratio: img.naturalWidth / img.naturalHeight }); };
    img.src = shown.src;
    if (img.complete && img.naturalWidth > 0) setRatio({ src: shown.src, ratio: img.naturalWidth / img.naturalHeight });
  }, [shown, ratio]);
  return createPortal(
    <AnimatePresence>
      {shown ? <Shown key="view" src={shown.src} label={shown.label} ratio={ratio?.src === shown.src ? ratio.ratio : 1} from={shown.from} radius={shown.radius} onClose={onClose} /> : null}
    </AnimatePresence>,
    document.body,
  );
}
