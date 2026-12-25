/*
 * The bar beside a shelf's scroller: the design's track and thumb drawn over the native scroll container
 * (whose own scrollbar `.pw-noscroll` hides), writing back to it. Under a shelf's card row it runs
 * across; beside an explorer's list or view it runs down. The thumb's length is the share of the content
 * on screen and it reaches both ends; it is placed by percentage so it follows any length.
 */
import { clientPoint } from '../../../../platform/device/viewport/viewport-space';
import { useEffect, useRef, useState, type DependencyList, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type UIEvent } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import { usePx } from '../../../design/scale';
import { cursors, SPACE } from '../../../design/styles';
import { useInteractionProfiles } from '../../../design/input-mode';
import { SCROLL } from './object-shelf';
import { visualRect } from '../../../design/visual-rect';
import { useMorphPresence } from '../../../primitives/morph';
import { useAway } from '../../../primitives/surface/away';
import { presence } from '../../../design/motion';
import { useObservedSize } from '../../../primitives/render/use-observed-size';

/** Which way a scroller scrolls: `x` across, `y` down. */
type Axis = 'x' | 'y';

/** The shortest thumb, as a share of its track: the design's least thumb on its row's track. */
const THUMB_LEAST = SCROLL.thumb.minW / SCROLL.track.w;

/**
 * The scroller `ref` holds as its scrollbar reads it along `axis`: `row` goes on the scroller, naming it
 * `id` and reporting its scroll (`offset`, in design px), and `bar` on its `ShelfScrollbar`, which writes
 * back to it. Where it stands and how far it reaches are read off the scroller's own box in design px
 * (over the shelf's scale), again whenever its box changes or one of `content` does, which lengthens it
 * without changing its box; a change of `reset` starts it at its start. A press on the track glides
 * there, except under reduced motion; a drag moves it at once, so it stays under the pointer.
 */
export function useShelfScrollbar(ref: RefObject<HTMLElement | null>, { id, content, reset, axis = 'x' }: {
  id: string; content: DependencyList; reset: string; axis?: Axis;
}): {
  offset: number;
  row: { id: string; onScroll: (e: UIEvent<HTMLElement>) => void };
  bar: Pick<Props, 'axis' | 'controls' | 'offset' | 'viewport' | 'content' | 'onScrollTo'>;
} {
  const { scale } = usePx();
  const reduced = useReducedMotionConfig() === true;
  const across = axis === 'x';
  const [offset, setOffset] = useState(0);
  const [reach, setReach] = useState({ viewport: 0, content: 0 });
  // The scroller's own box, never a client rect: its size, scroll size and offset are one coordinate space.
  useObservedSize(() => ref.current, ([el]) => {
    if (!el) return;
    const next = across
      ? { viewport: el.clientWidth / scale, content: el.scrollWidth / scale }
      : { viewport: el.clientHeight / scale, content: el.scrollHeight / scale };
    setReach((was) => (was.viewport === next.viewport && was.content === next.content ? was : next));
  }, [...content, scale, across]);
  useEffect(() => {
    const el = ref.current;
    if (el) el[across ? 'scrollLeft' : 'scrollTop'] = 0;
    setOffset(0);
  }, [reset, ref, across]);
  const scrollTo = (to: number, smooth: boolean) => {
    const el = ref.current;
    if (!el) return;
    const room = across ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    const at = Math.max(0, Math.min(room, to));
    if (smooth && !reduced && typeof el.scrollTo === 'function') el.scrollTo({ [across ? 'left' : 'top']: at, behavior: 'smooth' });
    else el[across ? 'scrollLeft' : 'scrollTop'] = at;
  };
  return {
    offset,
    row: { id, onScroll: (e) => setOffset((across ? e.currentTarget.scrollLeft : e.currentTarget.scrollTop) / scale) },
    bar: {
      axis, controls: id, offset, viewport: reach.viewport, content: reach.content,
      onScrollTo: (to, smooth) => scrollTo(to * scale, smooth),
    },
  };
}

interface Props {
  /** Which way it runs; across by default. */
  axis?: Axis;
  /** Where the scroller is scrolled to, and how much of it there is: all in design px. */
  offset: number;
  viewport: number;
  content: number;
  /** `glide` asks for the move to be arrived at rather than jumped to: a press on the track is a
   *  jump the eye has to follow, where a drag must stay under the pointer. */
  onScrollTo: (offset: number, glide: boolean) => void;
  /** The id of the scroller it scrolls. */
  controls: string;
  /** The bar's name, where the scroller holds something other than the object shelf's cards. */
  label?: string;
}

/** The thumb at rest, which the hover and press poses return to. */
const THUMB_REST = { scaleX: 1, scaleY: 1 };

export function ShelfScrollbar({ axis = 'x', offset, viewport, content, onScrollTo, label, controls }: Props) {
  const { px } = usePx();
  const t = useT();
  const across = axis === 'x';
  const ref = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState(false);
  const feel = useInteractionProfiles()[across ? 'scrollThumbX' : 'scrollThumbY'];

  const room = Math.max(0, content - viewport);
  // Positions here are shares of the track's length. With nothing to scroll the thumb is the whole
  // track: everything is on screen, which is what a full thumb says. An empty track would leave the bar
  // reading as a control that lost its handle, and the three items in Facilities are as much a state to
  // report as the forty in Flowers.
  const thumb = room > 0 ? Math.max(THUMB_LEAST, viewport / content) : 1;
  const travel = 1 - thumb;
  const start = room > 0 ? (offset / room) * travel : 0;
  // Named by the share of the content it stands for: a re-arrangement that changes the share crossfades
  // the old thumb into the new one.
  const presence = useMorphPresence(`${controls}-thumb-${Math.round(thumb * 100)}`);

  /** A thumb position (a share of the track from its start) back to a scroll offset. */
  const scrollFor = (at: number): number => {
    if (travel <= 0) return 0;
    return Math.min(room, Math.max(0, (at / travel) * room));
  };

  const pointerToTrack = (e: ReactPointerEvent): number | null => {
    const rect = ref.current ? visualRect(ref.current) : null;
    const length = rect ? (across ? rect.width : rect.height) : 0;
    if (!rect || length === 0) return null;
    const point = clientPoint(e);
    return ((across ? point.x : point.y) - (across ? rect.left : rect.top)) / length;
  };

  const down = (e: ReactPointerEvent, onThumb: boolean) => {
    const at = pointerToTrack(e);
    if (at === null) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setHeld(true);
    // Grabbing the thumb keeps the point under the pointer; pressing the track jumps the thumb's
    // centre there, so the press lands where the user aimed rather than a thumb's length away.
    grab.current = onThumb ? at - start : thumb / 2;
    onScrollTo(scrollFor(at - grab.current), !onThumb);
  };
  const up = () => { grab.current = null; setHeld(false); };

  const thick = px(SCROLL.thumb.h);
  const groove = { inset: px(SCROLL.track.y - SCROLL.thumb.y), size: px(SCROLL.track.h) };
  return (
    <div
      ref={ref}
      role="scrollbar"
      aria-label={label ?? t('shelf.scrollbar')}
      aria-controls={controls}
      aria-orientation={across ? 'horizontal' : 'vertical'}
      aria-valuemin={0}
      aria-valuemax={Math.round(room)}
      aria-valuenow={Math.round(offset)}
      onPointerDown={(e) => down(e, false)}
      onPointerMove={(e) => {
        if (!e.buttons || grab.current === null) return;
        const at = pointerToTrack(e);
        if (at !== null) onScrollTo(scrollFor(at - grab.current), false);
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={{
        position: 'absolute', left: 0, top: 0,
        ...(across ? { width: '100%', height: thick } : { width: thick, height: '100%' }),
        pointerEvents: room > 0 ? 'auto' : 'none', touchAction: 'none',
        cursor: cursors.clickable,
      }}
    >
      <span
        style={{
          position: 'absolute', borderRadius: groove.size, background: SCROLL.track.fill,
          ...(across
            ? { left: 0, top: groove.inset, width: '100%', height: groove.size }
            : { top: 0, left: groove.inset, height: '100%', width: groove.size }),
        }}
      />
      <motion.span
        data-testid="shell-shelf-thumb"
        {...presence}
        onPointerDown={(e) => { e.stopPropagation(); down(e, true); }}
        initial={false}
        animate={held ? feel.whileTap : hovered && feel.whileHover ? feel.whileHover : THUMB_REST}
        transition={feel.transition}
        style={{
          position: 'absolute', borderRadius: thick, background: SCROLL.thumb.fill,
          ...(across
            ? { left: `${start * 100}%`, top: 0, width: `${thumb * 100}%`, height: thick }
            : { top: `${start * 100}%`, left: 0, height: `${thumb * 100}%`, width: thick }),
        }}
      />
    </div>
  );
}

/** The bar's face inside `ScrollerWithBar` while it comes and goes, taking no input on its way out. */
function BarFace({ children }: { children: ReactNode }) {
  const fade = presence('control.fade', { opacity: 0 }, { reduced: useReducedMotionConfig() });
  return <motion.div {...useAway()} {...fade} style={{ position: 'absolute', inset: 0 }}>{children}</motion.div>;
}

/**
 * A scroller that runs down, `children`, with its `ShelfScrollbar` standing beside it at its right, as
 * tall as the scroller. `flex` is the place the scroller held in its parent, which this takes over; the
 * scroller spreads `useShelfScrollbar`'s `row` and fills the room left of the bar. With `hideStill` the
 * bar fades away while everything is on screen and back once there is something to scroll; its room
 * stays, so the scroller's width never changes with its content. `piece` marks the bar's room as a
 * piece of a re-arrangement, which only an explorer shows.
 */
export function ScrollerWithBar({ bar, label, flex, hideStill = false, piece, children }: {
  bar: Pick<Props, 'axis' | 'controls' | 'offset' | 'viewport' | 'content' | 'onScrollTo'>; label?: string; flex: string;
  hideStill?: boolean; piece?: Record<string, string>; children: ReactNode;
}) {
  const { px } = usePx();
  // Sizes are whole css px over the shelf's scale, so a share of a px is no room to scroll.
  const shown = !hideStill || bar.content - bar.viewport >= 1;
  return (
    <div style={{ display: 'flex', flex, minHeight: 0, minWidth: 0, gap: SPACE[4] }}>
      {children}
      <div {...piece} style={{ position: 'relative', flex: 'none', width: px(SCROLL.thumb.h) }}>
        <AnimatePresence initial={false}>
          {shown ? <BarFace key="bar"><ShelfScrollbar {...bar} label={label} /></BarFace> : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
