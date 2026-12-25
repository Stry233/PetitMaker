/** A rail button and the group it stands in, shared by the rail's three groups. */
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { tourTargetAttr, type TourTargetId } from '../../../chrome/tour/steps';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import type { HelpPageId } from '../../../../editor/help/page-schema';
import { btnReset, cursors, pressable, z, radii, UNAVAILABLE } from '../../../design/styles';
import { usePressRepeat } from '../../../primitives/controls/use-press-repeat';
import { useReveal } from '../../../primitives/callout/use-reveal';
import {
  type RailCell, } from '../../frame';
import { useTransition } from '../../../design/motion/use-motion';
import { cssMotion } from '../../../design/motion';
import { ACTIVE, INK, PLATE, PLATE_INK, plateShapeEdge } from '../../../design/tokens';
import { useFrameReadableWeight, useFrameZoom } from '../../use-frame-zoom';
import { roleSize } from '../../../design/text-weight';
import { RAIL } from '../../units';
import { useLocalReflow } from './use-local-reflow';
import { useNaturalWidth } from './use-natural-width';
import { useMorph } from '../../../primitives/morph';
import { TouchReach } from '../../../primitives/controls/TouchReach';

/** Apply the frame veil clock to caller-owned CSS properties. */
export const veilTransition = (hidden: boolean, ...properties: string[]) =>
  cssMotion(hidden ? 'frame.veil' : 'frame.unveil', [...properties]);
/** A group: a column against the right edge, its members close enough to read as one thing. Its
 *  `top` and `right` come from the frame's plan (`frame-plan.ts:planFrame`). */
export const group: CSSProperties = {
  position: 'fixed',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: RAIL.gap,
  // Above the bottom shelves: a shelf is as wide as the window and these three groups are the way
  // out of whatever it is showing, so they must never be the thing it covers.
  zIndex: z.column,
  // Only controls reclaim pointer events; empty grid cells and gaps must pass through to the map.
  pointerEvents: 'none',
};
/** What a control inside a group re-claims, the air around it having given it up. */
export const inGroup: CSSProperties = { pointerEvents: 'auto' };
/** How much bigger a button draws itself while the pointer is on it, taken from the hover every
 *  other button in the app answers with (`styles.ts:pressable`) rather than restated, so the rail
 *  acknowledges a pointer by the same amount the modals and the mode blocks do. */
const HOVER_SCALE = pressable.whileHover.scale;
/** A rail cell glides between discrete reflows on the rail's own reflow motion, or rides a scale glide a
 *  refold happens in (`useLocalReflow`), a refold a resize makes included: its group keeps to the
 *  window's edge (`LayoutState.byWindow`) while the cell travels inside it. */
const useRailReflow = (x: number, y: number, place: string) => useLocalReflow(x, y, place, { motionId: 'rail.group.reflow' });
/**
 * A round rail control: a fixed hit box under a pointer-transparent plate that grows with its localized
 * name toward the map, the glyph never moving.
 */
export function RailButton({
  morph, label, spoken, onPress, disabled, on, files, grow, repeat, cell, veiled, dim, unavailable, named, tourTarget, helpTarget, children,
}: {
  /** Its piece of the chrome's morph (`primitives/morph`), unique on the page: a rail button moves
   *  on its own, its group drawing nothing, so a refold carries each button to its new cell. */
  morph: string;
  label: string;
  /** The name read aloud where the button shows words of its own, which the name must hold (WCAG 2.5.3);
   *  `label` stays the name the pill shows. */
  spoken?: string;
  onPress: () => void;
  disabled?: boolean;
  /** In force: the drawing marks a held state by filling the same plate yellow. */
  on?: boolean;
  /** Grid column count used to animate changes to this button's cell. */
  files?: number;
  /**
   * Which way the name opens: away from the edge the group hangs on. In a folded group the pill paints over
   * its earlier neighbour and closes before the pointer can reach the word.
   */
  grow: 'left' | 'right';
  /** Milliseconds between repeats while the button is held. Only for a stepper, whose action means
   *  something again each time it is done. */
  repeat?: number;
  /** Which cell of its group's grid this button stands in (`frame.ts:railCell`). */
  cell?: RailCell;
  /** Drawn and taken out of reach: the interface is hidden and this is not the way back. */
  veiled?: boolean;
  /** Standing on a bare map with nothing else around it, so it holds back until it is reached for. */
  dim?: boolean;
  /** The device cannot do what this button offers. It stays pressable so the press can say why.
   *  `'folded'`: its name is a reading of what it reached, so it dims only once the name has
   *  folded away, and stands at full strength while the name is open. */
  unavailable?: boolean | 'folded';
  /** The name stands open without a pointer on the button: what the button shows has just changed. */
  named?: boolean;
  /** The tour points at this button. It is the plate that is marked, not the group: a spotlight
   *  covering the whole kit would light six controls to explain one. */
  tourTarget?: TourTargetId;
  helpTarget?: HelpPageId;
  children: ReactNode;
}) {
  const weightAt = useFrameReadableWeight();
  const reach = useTransition('rail.name.reach');
  const reveal = useReveal();
  const nameRef = useRef<HTMLSpanElement>(null);
  // Re-measured on the word itself, which is what a language change is.
  const nameW = useNaturalWidth(nameRef, label, 0.5);

  const piece = useMorph(`rail-${morph}`);
  const zoom = useFrameZoom();
  const held = usePressRepeat(() => { onPress(); }, repeat ?? 0);
  const repeating = repeat !== undefined && !disabled;
  // Reached for: hovered in PC mode, held in touch mode (`useReveal`). A disabled button is named
  // explicitly rather than left to the browser: no pointer event is delivered to one, so the reveal
  // cannot turn on, but a button that goes disabled while the pointer rests on it (undo, running
  // out of stack) gets no leave either.
  const reached = reveal.shown && !disabled;
  const open = reached || !!named;
  // Whether the name has folded away, which the plate's own motion says as it lands.
  const [folded, setFolded] = useState(!open);
  if (open && folded) setFolded(false);
  const dimmed = disabled || (unavailable === 'folded' ? folded : !!unavailable);
  const plateW = RAIL.button + (open ? nameW + RAIL.namePad : 0);
  // The end the plate is pinned to, and so the end everything it does happens away from: the pill
  // opens from it, the growth spreads from it, the press pulls back toward it. Anywhere else and
  // the glyph the pointer is on would be the thing that moves.
  const anchor = grow === 'left' ? 'right center' : 'left center';
  // Only discrete cell changes animate; scaling keeps the local coordinates unchanged.
  const place = `${files ?? 1}:${cell?.column ?? 1}:${cell?.row ?? 1}`;
  const offset = useRailReflow(((cell?.column ?? 1) - (files ?? 1)) * (RAIL.button + RAIL.gap),
    ((cell?.row ?? 1) - 1) * (RAIL.button + RAIL.gap), place);
  const name = (
    <span
      ref={nameRef}
      style={{
        flex: 'none', whiteSpace: 'nowrap', color: on ? INK : PLATE_INK,
        fontSize: roleSize('label'), fontWeight: weightAt(800, roleSize('label')), lineHeight: 1,
        [grow === 'left' ? 'paddingLeft' : 'paddingRight']: RAIL.namePad,
      }}
    >
      {label}
    </span>
  );
  return (
    <ActionButton
      interaction="tap" dim="caller"
      {...(repeating ? held : { onClick: onPress })}
      {...(tourTarget ? tourTargetAttr(tourTarget) : {})}
      {...(helpTarget ? helpTargetAttr(helpTarget) : {})}
      {...piece}
      aria-label={spoken ?? label}
      data-name-open={open}
      // No `title`: the pill is this button's name, and a native tooltip arriving over it a second
      // later is the same word said twice in two type faces.
      disabled={disabled}
      {...(unavailable ? { 'aria-disabled': true } : {})}
      {...reveal.bind}
      onPointerDown={(e) => { reveal.bind.onPointerDown(); if (repeating) held.onPointerDown(e); }}
      onPointerUp={() => { reveal.bind.onPointerUp(); if (repeating) held.onPointerUp(); }}
      onPointerCancel={() => { reveal.bind.onPointerCancel(); if (repeating) held.onPointerCancel(); }}
      onPointerLeave={() => { reveal.bind.onPointerLeave(); if (repeating) held.onPointerLeave(); }}
      style={{
        ...btnReset,
        ...inGroup,
        ...offset,
        position: 'relative',
        gridColumnStart: cell?.column,
        gridRowStart: cell?.row,
        width: RAIL.button, height: RAIL.button, borderRadius: radii.pill,
        color: INK, flex: 'none',
        // The veil is the button's own, so a morph that veils or unveils it fades the whole piece.
        visibility: veiled ? 'hidden' : undefined,
        opacity: veiled ? 0 : 1,
        transition: veilTransition(!!veiled, 'visibility', 'opacity'),
        cursor: disabled || unavailable ? cursors.blocked : cursors.clickable,
        transformOrigin: anchor,
      }}
    >
      <motion.span
        aria-hidden
        initial={false}
        animate={{ width: plateW, scale: reached ? HOVER_SCALE : 1 }}
        transition={reach}
        onAnimationComplete={() => { if (!open) setFolded(true); }}
        style={{
          position: 'absolute', top: 0, [grow === 'left' ? 'right' : 'left']: 0,
          height: RAIL.button, borderRadius: radii.pill, overflow: 'hidden',
          background: on ? ACTIVE : PLATE,
          display: 'flex', alignItems: 'center',
          // The button's whole ink, so the two dimmings are drawn here: a dimmed drawing is a dimmed button.
          opacity: dimmed ? UNAVAILABLE : dim && !reveal.shown ? 0.45 : 1,
          transition: veilTransition(false, 'opacity'),
          // The drawing takes no pointer events, so the square underneath it is the whole of what
          // hit-testing sees whatever this shape is doing.
          pointerEvents: 'none',
          transformOrigin: anchor,
          // Anchored at the glyph's end, so what a closed plate clips off is the name and never the
          // drawing.
          justifyContent: grow === 'left' ? 'flex-end' : 'flex-start',
          // The map hairline as the plate's ring (`plateShapeEdge`); the dilation filter smears in WebKit as the width animates.
          boxShadow: plateShapeEdge(),
        }}
      >
        {grow === 'left' ? name : null}
        <span
          style={{
            width: RAIL.button, height: RAIL.button, flex: 'none',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          {children}
        </span>
        {grow === 'right' ? name : null}
      </motion.span>
      <TouchReach w={RAIL.button} h={RAIL.button} zoom={zoom} />
    </ActionButton>
  );
}
