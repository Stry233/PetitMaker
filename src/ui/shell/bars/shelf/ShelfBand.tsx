/** The shelves' backing: a band across the window's foot that cards stand up out of (`units.ts:PLATE_BAND`),
 *  as tall as the frame's plan makes it (`frame-plan.ts:FrameLayout.bar`) from its container's foot. */
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type DOMAttributes } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion, seconds } from '../../../design/motion';
import { visualRect } from '../../../design/visual-rect';
import { radii } from '../../../design/styles';
import { DARK_PLATE, INSET, PANEL_EDGE, PANEL_EDGE_WIDTH, PLATE } from '../../../design/tokens';
import { useFrameLayout, usePlanGlide } from '../../frame-layout';
import { MORPHING_ATTR, useMorph } from '../../../primitives/morph';
import { LANDSCAPE_BAR } from '../../frame-plan';
import { PLATE_BAND } from '../../units';

/** The root custom property by which a held handle grows or shrinks the upright band past React, in
 *  frame px (`use-handle-follow.ts`); the band, its one reader, clears it as it stops reading it. */
export const BAR_PANEL_DRAG_VAR = '--bar-panel-drag';

/** Marks the upright bar's band, whose top edge the panels standing on it clip to while it moves. */
const BAR_BAND_ATTR = 'data-bar-band';

/** Marks a panel standing on the upright band (`bar-panel.tsx:useBarSurface`'s root). */
const BAR_PANEL_SELECTOR = '[data-bar-panel]';

/** How long past its declared glide a clip waits for the band before it lets the panel show whole. */
const CLIP_GRACE_MS = 600;

/** How far the clip stands out past a panel's sides and foot, so only the band's moving top edge cuts
 *  anything: rings and plates that bleed past the panel's box elsewhere stay whole. */
const CLIP_OUTSET = 48;

const clipping = new WeakMap<HTMLElement, () => void>();

/**
 * Holds `root`, a panel standing on the upright band, to the band's top edge on every frame while the
 * band glides (`shell.bar.expand`), growing or shrinking: where the band stands lower than the panel's
 * top the panel is clipped there, so what it holds, still arriving or leaving, never stands over the map
 * past the band; where the band stands higher, the panel rides its top edge down (`translate`), so a
 * panel that shrank at once moves with the band rather than leaving it empty above. A held WAAPI
 * effect, so it applies from this frame's paint and outranks the inline clip Framer keeps for a panel's
 * rise; let go once the band no longer glides and the grace a band that never starts waits is past, so
 * nothing is clipped or moved at rest. A panel whose pieces travel as this starts is clipped but never
 * moved, since its travelling copies land where it stands unmoved. Callers skip it under reduced motion,
 * where the band steps.
 */
export function clipToBand(root: HTMLElement): void {
  if (typeof root.animate !== 'function') return;
  const band = document.querySelector<HTMLElement>(`[${BAR_BAND_ATTR}]`);
  if (!band) return;
  clipping.get(root)?.();
  const holdAt = (top: number, ride: number) => {
    const at = { clipPath: `inset(${top}px -${CLIP_OUTSET}px -${CLIP_OUTSET}px -${CLIP_OUTSET}px)`, translate: `0 ${ride}px` };
    return [at, at];
  };
  const span = seconds('shell.bar.expand') * 1000;
  const held = root.animate(holdAt(-CLIP_OUTSET, 0), { duration: span, fill: 'forwards' });
  const until = performance.now() + span + CLIP_GRACE_MS;
  let frame = 0;
  let ride = 0;
  const rides = root.querySelector(`[${MORPHING_ATTR}]`) === null && !root.hasAttribute(MORPHING_ATTR);
  const stop = () => { cancelAnimationFrame(frame); held.cancel(); if (clipping.get(root) === stop) clipping.delete(root); };
  clipping.set(root, stop);
  const follow = () => {
    const gliding = band.getAnimations().some((animation) => animation.playState === 'running');
    if (!root.isConnected || !band.isConnected || (performance.now() > until && !gliding)) { stop(); return; }
    const box = visualRect(root);
    const scale = root.offsetHeight > 0 ? box.height / root.offsetHeight : 1;
    // Read against where the panel stands unmoved, the ride this effect gives it taken out.
    const above = (visualRect(band).top - box.top) / scale + ride;
    ride = rides && above < -0.5 ? above : 0;
    if (held.effect instanceof KeyframeEffect) held.effect.setKeyframes(holdAt(above > 0.5 ? above : -CLIP_OUTSET, ride));
    frame = requestAnimationFrame(follow);
  };
  follow();
}

/** Starts the clip on every panel on the band as the band's height starts to glide. */
function clipTenants(e: TransitionEvent): void {
  if (e.target !== e.currentTarget || e.propertyName !== 'height') return;
  for (const root of document.querySelectorAll<HTMLElement>(BAR_PANEL_SELECTOR)) clipToBand(root);
}

/**
 * `tone` is the shelves' dark plate or the cream the upright mode bar stands on; `height` overrides the
 * plan's shelf band, and a change of it glides as the bar's one surface. `upright` draws the upright
 * bar's shape: window wide, square at the foot, its top corners rounded and edged like a card. `bare`
 * draws no fill or edge and lets presses through to the map, so the band fades in and out in place.
 * `morph` names it as a piece of the chrome's morph, which takes it box to box: a band holds nothing
 * that could stretch.
 */
export function ShelfBand({ tone = 'dark', height, upright = false, bare = false, held = false, testId = 'bar-plate', morph, piece, pull }: {
  tone?: 'dark' | 'cream'; height?: number; upright?: boolean; bare?: boolean; morph?: string;
  /** What it wears as a piece of a re-arrangement inside its surface (`primitives/morph:morphScope`). */
  piece?: Record<string, string>;
  /** Pointer handlers for a band a finger pulls to resize what stands on it. */
  pull?: Pick<DOMAttributes<HTMLSpanElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>;
  /** True while a finger holds the handle of the panel on it: the height then follows the finger at
   *  once, `BAR_PANEL_DRAG_VAR` added, and the hold's end clears that offset as the band takes the
   *  height the hold left (`use-handle-follow.ts` clears it as a hold starts). */
  held?: boolean;
  testId?: string;
}) {
  const bar = useFrameLayout()?.bar ?? LANDSCAPE_BAR;
  const grow = usePlanGlide('shell.bar.expand');
  const reduced = useReducedMotionConfig() === true;
  const ref = useRef<HTMLSpanElement>(null);
  // A native listener: the band's glide starting is what every panel on it clips to.
  useEffect(() => {
    const band = ref.current;
    if (!upright || reduced || !band) return undefined;
    band.addEventListener('transitionrun', clipTenants);
    return () => band.removeEventListener('transitionrun', clipTenants);
  }, [upright, reduced]);
  // A hold's end reaches the band only with the claim of the height it left, a commit after the panel's:
  // the offset stays until that commit, so the band goes from the finger's height to the new one and no
  // frame draws the height the hold began at.
  useLayoutEffect(() => {
    if (!upright || !held) return undefined;
    return () => { document.documentElement.style.removeProperty(BAR_PANEL_DRAG_VAR); };
  }, [upright, held]);
  const h = height ?? bar.height;
  const marked = useMorph(morph ?? '', 'fill');
  const shape: CSSProperties = upright
    ? {
      left: 0, right: 0, bottom: 0, height: held ? `calc(${h}px + var(${BAR_PANEL_DRAG_VAR}, 0px))` : h, borderRadius: `${radii.lg}px ${radii.lg}px 0 0`,
      borderTop: bare ? `${PANEL_EDGE_WIDTH}px solid transparent` : PANEL_EDGE,
      // Under a frame zoom below 1, Chromium (seen in headless 156 on SwiftShader) leaves the old top
      // corners' edge painted where the band has grown past them, a seam across the open panel; a
      // layer of its own repaints whole.
      willChange: 'transform',
    }
    : { left: -PLATE_BAND.overhang, right: -PLATE_BAND.overhang, bottom: -PLATE_BAND.radius, height: h + PLATE_BAND.radius, borderRadius: PLATE_BAND.radius };
  return (
    <span
      data-testid={testId}
      ref={ref}
      {...(morph ? marked : {})}
      {...piece}
      {...pull}
      {...(upright ? { [BAR_BAND_ATTR]: '' } : {})}
      style={{
        position: 'absolute', boxSizing: 'border-box', ...shape,
        // The upright cream band sits a step down the ramp, so the button plates standing on it read.
        background: bare ? 'transparent' : tone === 'dark' ? DARK_PLATE : upright ? INSET : PLATE,
        // A height the window's size alone re-planned is taken at once, as the rest of the frame is.
        transition: [grow(held ? [] : ['height']), cssMotion('shell.bar.expand', ['background-color', 'border-top-color'])].filter(Boolean).join(', '),
        // Solid: the shelf root lets the map through around it, but a press or drag on the band is the shelf's.
        pointerEvents: bare ? 'none' : 'auto',
        ...(pull ? { touchAction: 'none' } : {}),
      }}
    />
  );
}
