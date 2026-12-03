/**
 * A wide shelf that unfolds in place into its explorer and folds back (the Blueprint strip, the object
 * shelf): one root standing over the whole window, open to the map, so the pieces' frame stays put as
 * the band grows from the strip's height to the explorer's; the band takes the upright bar's shape
 * window wide when unfolded, up to the column's top (`FrameLayout.bar.unfold`), and the shell raises
 * the frame over the column meanwhile (`Shell.tsx`). Every piece both arrangements show travels
 * between the two (`primitives/morph.ts:morphScope`, `unfold-pieces.ts`).
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { easingCss, seconds } from '../../../design/motion';
import type { MotionId } from '../../../design/motion/registry';
import { clientPoint } from '../../../../platform/device/viewport-space';
import { useTouchMode } from '../../../design/input-mode';
import { useUiPreview } from '../../../design/preview';
import { mapEdgeAttr } from '../../../primitives/map-edge';
import { useAway } from '../../../primitives/away';
import { morphScope, type MorphFirst } from '../../../primitives/morph';
import { MorphOnChange } from '../../../primitives/MorphOnChange';
import { SEAM_HANDLE } from '../../../primitives/SeamHandle';
import { useFrameLayout } from '../../frame-layout';
import { PanelTone, type BarSurface } from '../bar-panel';
import { ShelfBand } from '../ShelfBand';
import { PiecesKept, useBandGuide } from './unfold-pieces';

/** How far a finger pulls the wide band up to unfold it, in visual px: a handle's depth, well past any
 *  drag threshold. */
const PULL = SEAM_HANDLE.h;

/** Under touch, a finger pulling the strip's band up unfolds it. */
function useBandPull(on: boolean, unfold: () => void) {
  const grab = useRef<{ id: number; y: number } | null>(null);
  if (!on) return undefined;
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLSpanElement>) => {
      grab.current = { id: e.pointerId, y: clientPoint(e).y };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLSpanElement>) => {
      const g = grab.current;
      if (!g || g.id !== e.pointerId) return;
      const dy = clientPoint(e).y - g.y;
      if (dy <= -PULL) { grab.current = null; unfold(); }
    },
    onPointerUp: () => { grab.current = null; },
    onPointerCancel: () => { grab.current = null; },
  };
}

/** The band, found in the shelf's root by its piece of the chrome's morph. */
const BAND = '[data-morph="bar-band"]';

/** The band's shape as its layout draws it, as one keyframe: the strip's rounded plate and the
 *  explorer's window-wide panel differ in every edge and corner, which it glides between itself
 *  rather than being scaled, which would stretch its corners. */
function bandShape(el: HTMLElement): Keyframe {
  const cs = getComputedStyle(el);
  return {
    left: cs.left, right: cs.right, bottom: cs.bottom, height: cs.height,
    borderTopLeftRadius: cs.borderTopLeftRadius, borderTopRightRadius: cs.borderTopRightRadius,
    borderBottomLeftRadius: cs.borderBottomLeftRadius, borderBottomRightRadius: cs.borderBottomRightRadius,
  };
}

/** Which of the shelf's re-arrangements a commit makes: the strip unfolding into the explorer or
 *  folding back, or the open explorer re-arranging its view. */
export type ShelfChange = 'unfold' | 'arrange';

/**
 * `surface` is the shelf's wide bar surface; `change` is what every re-arrangement changes and
 * `changing`, read as a commit is measured, which one that commit makes; the unfolding plays `unfold`,
 * and a re-arrangement of the open explorer plays `arrange` over what `view` finds in the root, where
 * the explorer re-arranges at all. `onPull`, under touch, lets a finger pulling the folded band up
 * unfold it. `children` draws the strip or the explorer at the explorer's `height`, in css px.
 */
export function UnfoldingShelf({ surface, unfolded, change, changing, unfold, arrange, onPull, attrs, children }: {
  surface: BarSurface;
  unfolded: boolean;
  change: string;
  changing: () => ShelfChange;
  unfold: MotionId;
  arrange?: { motion: MotionId; view: (root: HTMLElement) => HTMLElement | null };
  onPull?: () => void;
  attrs?: Record<string, string>;
  children: (height: number) => ReactNode;
}) {
  const layout = useFrameLayout();
  const touch = useTouchMode();
  const reduced = useReducedMotionConfig() === true;
  const preview = useUiPreview();
  const still = reduced || preview;
  const [morph] = useState(() => morphScope({ lift: true }));
  useEffect(() => () => morph.stop(), [morph]);
  const guide = useBandGuide();
  const height = layout?.bar.unfold ?? surface.bar.height;
  // The layer stack the column opened would stand over the explorer that covers the column.
  const setLayerMode = layout?.setLayerMode;
  useEffect(() => { if (unfolded) setLayerMode?.('pill'); }, [unfolded, setLayerMode]);
  const pull = useBandPull(touch && !unfolded && !!onPull, () => onPull?.());
  const { ref } = surface.root;
  /** The band as it stood before the commit that folds or unfolds it. */
  const bandWas = useRef<Keyframe | null>(null);
  const band = () => ref.current?.querySelector<HTMLElement>(BAND) ?? null;
  const kind = useRef<ShelfChange>('unfold');
  const measure = (): MorphFirst | null => {
    if (still || !ref.current) return null;
    kind.current = changing();
    if (kind.current === 'arrange') {
      bandWas.current = null;
      const view = arrange?.view(ref.current);
      return view ? morph.measure(view) : null;
    }
    const el = band();
    bandWas.current = el ? bandShape(el) : null;
    return morph.measure(ref.current);
  };
  const play = (first: MorphFirst) => {
    if (kind.current === 'arrange') { if (arrange) morph.play(first, arrange.motion); return; }
    morph.play(first, unfold);
    const el = band(), was = bandWas.current;
    if (!el || !was) return;
    // Held at its old shape through the frame the morph holds its pieces, then set off with them.
    const grow = el.animate([was, bandShape(el)], { duration: seconds(unfold) * 1000, easing: easingCss(unfold) });
    grow.pause();
    requestAnimationFrame(() => { if (grow.playState === 'paused') grow.play(); });
  };
  return (
    <motion.div {...attrs} {...surface.root} style={{
      ...surface.root.style, top: 0, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
    }}>
      <PanelTone tone={surface.tone}>
        <MorphOnChange<MorphFirst> change={change} measure={measure} play={play}>
          <div {...mapEdgeAttr('bottom')} style={{ position: 'relative', display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
            <ShelfBand tone="dark" morph="bar-band" upright={unfolded} piece={guide}
              {...(unfolded ? { height } : {})} {...(pull ? { pull } : {})} />
            {children(height)}
          </div>
        </MorphOnChange>
      </PanelTone>
    </motion.div>
  );
}

/** The explorer folded but kept mounted (a carried card folded it, so the card holding the pointer
 *  stays; or it is warmed to unfold): drawn nowhere, clipped to nothing, away and wearing no piece ids,
 *  so no morph, hit test, focus or reading finds it until it unfolds again. While it `holds` the
 *  carried card it is hidden from reading but not inert, since Chromium dispatches no pointer event to
 *  an inert element that has captured the pointer, and the release would reach nothing that counts
 *  the pointer up. */
export function ExplorerKept({ hidden, holds = false, children }: { hidden: boolean; holds?: boolean; children: ReactNode }) {
  const inert = useAway(hidden && !holds);
  const away = hidden && holds ? { 'aria-hidden': true } : inert;
  return (
    <div {...away} style={hidden
      ? { position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none' }
      : { display: 'contents' }}>
      <PiecesKept.Provider value={hidden}>{children}</PiecesKept.Provider>
    </div>
  );
}
