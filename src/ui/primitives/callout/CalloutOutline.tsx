import { useLayoutEffect, useRef, type CSSProperties, type MutableRefObject } from 'react';
import { arrowFoot, calloutPath, type CalloutArrow, type CalloutSide } from './callout-shape';
import { useObservedSize } from '../render/use-observed-size';

/**
 * Where the arrow points: the edge it stands on (`side`, the direction it points) and the point it
 * aims at, `at` px along that edge from its start (its left end, or its top end on a side edge),
 * or from its far end with `fromEnd`; `'centre'` is the edge's middle.
 */
export interface CalloutAim { side: CalloutSide; at: number | 'centre'; fromEnd?: boolean }

/** Re-aims a drawn outline without a render, for a bubble its owner places imperatively. */
export type CalloutAimer = MutableRefObject<((aim: CalloutAim) => void) | null>;

/** Behind the host's content, inside the stacking context the host must form (`isolation: isolate` or its own). */
const svgBox: CSSProperties = { position: 'absolute', zIndex: -1, overflow: 'visible', pointerEvents: 'none' };

/**
 * The plate of an arrowed bubble, drawn as one SVG outline behind its content: the bubble's border
 * box with corner `radius` and the arrow on the `aim` edge (`callout-shape.ts`). The bubble must
 * be positioned, form a stacking context and not draw its own background, border or shadow; it
 * reads the bubble's size whenever its box changes. `stroke` is drawn inside the box, as a CSS
 * border is; `filter` carries a shadow, which then runs round the arrow. Inside a layer drawn at
 * `scale` times the bubble's px (`design/shape-edge.tsx` on WebKit), it measures that layer instead.
 */
export function CalloutOutline({ aim, aimer, radius, arrow, fill, stroke, strokeWidth = 1, filter, scale = 1 }: {
  aim: CalloutAim;
  aimer?: CalloutAimer;
  radius: number;
  arrow: CalloutArrow;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  filter?: string;
  scale?: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const path = useRef<SVGPathElement>(null);
  const aimed = useRef(aim);
  // The host's border box and border as last measured: a re-aim reuses them, since reading them
  // after its owner moved the bubble would force a layout, and any change of size re-measures.
  const box = useRef<{ w: number; h: number; left: number; top: number } | null>(null);
  const draw = (measure: boolean) => {
    const el = svg.current, host = el?.parentElement;
    if (!el || !host || !path.current) return;
    if (measure || !box.current) box.current = { w: host.offsetWidth, h: host.offsetHeight, left: host.clientLeft, top: host.clientTop };
    const held = box.current;
    const w = held.w / scale, h = held.h / scale;
    const now = aimed.current;
    const length = now.side === 'up' || now.side === 'down' ? w : h;
    const foot = arrowFoot(length, Math.min(radius, w / 2, h / 2), arrow, now.at === 'centre' ? length / 2 : now.fromEnd ? length - now.at : now.at);
    // The svg covers the host's border box; a host border would otherwise offset it.
    el.style.left = `${-held.left}px`;
    el.style.top = `${-held.top}px`;
    el.style.width = `${held.w}px`;
    el.style.height = `${held.h}px`;
    el.setAttribute('viewBox', `0 0 ${w} ${h}`);
    path.current.setAttribute('d', calloutPath({ w, h, radius, side: now.side, ...foot, arrow, inset: stroke ? strokeWidth / 2 : 0 }));
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const { side, at, fromEnd } = aim;
  useLayoutEffect(() => {
    aimed.current = { side, at, ...(fromEnd ? { fromEnd } : {}) };
    drawRef.current(true);
  }, [side, at, fromEnd]);
  useLayoutEffect(() => { drawRef.current(true); }, [radius, arrow.half, arrow.depth, scale, stroke, strokeWidth]);
  useLayoutEffect(() => {
    if (!aimer) return undefined;
    aimer.current = (next) => { aimed.current = next; drawRef.current(false); };
    return () => { aimer.current = null; };
  }, [aimer]);
  useObservedSize(() => svg.current?.parentElement, () => drawRef.current(true), []);
  return (
    <svg ref={svg} aria-hidden style={{ ...svgBox, ...(filter ? { filter } : {}) }}>
      <path ref={path} fill={fill} {...(stroke ? { stroke, strokeWidth } : {})} />
    </svg>
  );
}
