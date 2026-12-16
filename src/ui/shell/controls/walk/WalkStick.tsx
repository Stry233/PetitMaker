/**
 * The touch stick of the 3D map's walking views, in the treatment everything on the map wears
 * (`tokens.ts:MAP_LABEL`): a thin cream ring with one dark hairline on each side and nothing inside
 * it, and a knob that is a rail button's plate without a drawing. A push lights the part of the ring
 * it points at. The push is all it reports (`view/interaction/walk-intent.ts`), so its look changes
 * without touching the walk.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { motion } from 'framer-motion';
import { setWalkStick } from '../../../../view/interaction/walk-intent';
import { cssMotion, NO_MOTION } from '../../../design/motion';
import { useTransition } from '../../../design/motion/use-motion';
import { useInteractionProfiles } from '../../../design/input-mode';
import { z } from '../../../design/styles';
import { ACTIVE, INK, MAP_EDGE_ALPHA, MAP_TEXT, PLATE, plateShapeEdge, rgbaOf } from '../../../design/tokens';
import { useFrameZoom } from '../../use-frame-zoom';

/** The stick in CSS px, a thumb's size whatever scale the frame is drawn at: its ring, its knob, and
 *  how far the knob travels, which keeps the knob inside the ring. */
const THUMB = { base: 132, knob: 48, travel: 37 };
/** The ring's line and the hairline on each side of it, in CSS px, and the ring's radius to the
 *  line's middle, which keeps both inside the base. */
const LINE = 3, HAIR = 0.5;
const RING = THUMB.base / 2 - LINE / 2 - HAIR;
/** Half the lit part of the ring, in radians, and how far the knob is pushed before it lights, in CSS px. */
const LIT = 0.5, LIT_FROM = 6;
const EDGE = rgbaOf(INK, MAP_EDGE_ALPHA);
const C = THUMB.base / 2;
/** The lit part, drawn pointing right; the stick turns it to the push. */
const LIT_ARC = `M ${C + RING * Math.cos(-LIT)} ${C + RING * Math.sin(-LIT)} A ${RING} ${RING} 0 0 1 ${C + RING * Math.cos(LIT)} ${C + RING * Math.sin(LIT)}`;

export function WalkStick({ left, bottom, label }: { left: number; bottom: number; label: string }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [held, setHeld] = useState(false);
  const finger = useRef<number | null>(null);
  const base = useRef<HTMLDivElement>(null);
  const zoom = useFrameZoom();
  // The frame stands under its zoom, so its own px are these lengths over it.
  const BASE = THUMB.base / zoom, KNOB = THUMB.knob / zoom, TRAVEL = THUMB.travel / zoom;
  const lit = Math.hypot(knob.x, knob.y) * zoom >= LIT_FROM;
  // The lit part keeps its place while it fades, so a lifted thumb does not swing it to the knob's rest.
  const toward = useRef(0);
  if (lit) toward.current = (Math.atan2(knob.y, knob.x) * 180) / Math.PI;
  const settle = useTransition('scene.stick.settle');
  const press = useInteractionProfiles().actionTap.whileTap;
  useEffect(() => () => setWalkStick(0, 0), []);
  const push = (e: PointerEvent): void => {
    const box = base.current!.getBoundingClientRect();
    let dx = (e.clientX - (box.left + box.width / 2)) / zoom, dy = (e.clientY - (box.top + box.height / 2)) / zoom;
    const far = Math.hypot(dx, dy);
    if (far > TRAVEL) { dx *= TRAVEL / far; dy *= TRAVEL / far; }
    setKnob({ x: dx, y: dy });
    setWalkStick(dx / TRAVEL, -dy / TRAVEL);
  };
  const rest = (): void => {
    finger.current = null;
    setHeld(false);
    setKnob({ x: 0, y: 0 });
    setWalkStick(0, 0);
  };
  return (
    <div
      ref={base}
      role="application"
      aria-label={label}
      data-testid="walk-stick"
      data-held={held}
      onPointerDown={(e) => {
        if (finger.current !== null) return;
        finger.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        setHeld(true);
        push(e);
      }}
      onPointerMove={(e) => { if (finger.current === e.pointerId) push(e); }}
      // Another finger's lift, on the map or on a control, is not the stick's.
      onPointerUp={(e) => { if (finger.current === e.pointerId) rest(); }}
      onPointerCancel={(e) => { if (finger.current === e.pointerId) rest(); }}
      style={{
        position: 'fixed', left, bottom, width: BASE, height: BASE, borderRadius: '50%', zIndex: z.column,
        // The frame's planes pass presses through to the map; the stick takes its own.
        pointerEvents: 'auto', touchAction: 'none',
        display: 'grid', placeItems: 'center',
      }}
    >
      {/* Drawn in CSS px, so the line and its hairlines are the same width at every scale of the frame. */}
      <svg aria-hidden viewBox={`0 0 ${THUMB.base} ${THUMB.base}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        <circle cx={C} cy={C} r={RING} fill="none" stroke={EDGE} strokeWidth={LINE + 2 * HAIR} />
        <circle cx={C} cy={C} r={RING} fill="none" stroke={MAP_TEXT} strokeWidth={LINE} />
        <g transform={`rotate(${toward.current} ${C} ${C})`} style={{ opacity: lit ? 1 : 0, transition: cssMotion('scene.stick.hold', ['opacity']) }}>
          <path d={LIT_ARC} fill="none" stroke={EDGE} strokeWidth={LINE + 2 * HAIR} strokeLinecap="round" />
          <path d={LIT_ARC} fill="none" stroke={ACTIVE} strokeWidth={LINE} strokeLinecap="round" />
        </g>
      </svg>
      <motion.span
        aria-hidden
        initial={false}
        animate={{ x: knob.x, y: knob.y, scale: held ? press.scale : 1 }}
        // The knob is under the thumb at once; only the way back and the press are motions.
        transition={{ ...settle, ...(held ? { x: NO_MOTION, y: NO_MOTION } : {}) }}
        style={{ position: 'relative', width: KNOB, height: KNOB, borderRadius: '50%', background: PLATE, boxShadow: plateShapeEdge(), pointerEvents: 'none' }}
      />
    </div>
  );
}
