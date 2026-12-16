/**
 * The run of a long list of like items a scroller keeps in the page: those within about a screen of
 * what it shows, so a list of hundreds mounts tens and swapping one list for another stays cheap. The
 * items it leaves out stand as padding (`before`, `after`) on the box that holds the rest, so the
 * scroll length, and every bar and fade reading it, are those of the whole list.
 *
 * Items stand in lines along the scroll axis, `per` to a line (a grid's columns, one in a row or a
 * list), a line every `stride` css px from `lead` past the content's start. Before the page has laid
 * any out, `guess` says where they stand and how long the view is, from the layout the caller plans,
 * so the first commit already holds what the view shows (a morph measures that commit); after it the
 * items drawn say, each marked by `mark(index)`. With no guess the whole list stands, as where nothing
 * lays the page out.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { offsetWithin, readScrollGeometry, useScrollGeometry, type ScrollGeometry } from './scroll-geometry';
import { useEffectEvent } from '../render/use-effect-event';

/** On each item a windowed list draws, its index in the whole list. */
const WINDOW_INDEX_ATTR = 'data-window-index';

/** Where a windowed list's lines stand, in the scroller's local css px. */
interface WindowShape {
  /** From one line's start to the next's. */
  stride: number;
  /** From the content's start to the first line's. */
  lead: number;
  /** Items to a line. */
  per: number;
}

/** The lines before any is drawn, and the length of the view along the axis. */
interface WindowGuess extends WindowShape { view: number }

export interface WindowRange {
  /** The first item kept and the one past the last. */
  start: number;
  end: number;
  /** The room the items left out before and after take, in css px along the axis. */
  before: number;
  after: number;
  /** What an item kept wears, by its index in the whole list. */
  mark: (index: number) => Record<string, string>;
  /** Where the line holding item `index` starts, in css px from the content's start. */
  at: (index: number) => number;
  /** Reads the view and the lines drawn now and takes the run they ask for; in a layout effect, the
   *  run commits before the frame paints, as after a scroll the caller sets itself. */
  sync: () => void;
}

interface Span { start: number; end: number }

/** How many screens past the view on each side stay in the page. */
const SLACK = 1;

const mark = (index: number): Record<string, string> => ({ [WINDOW_INDEX_ATTR]: String(index) });

/** The lines the items drawn in `scroller` stand in, where at least two lines are drawn. */
function measured(scroller: HTMLElement, axis: 'x' | 'y', was: WindowShape): WindowShape | null {
  const items = Array.from(scroller.querySelectorAll<HTMLElement>(`[${WINDOW_INDEX_ATTR}]`), (el) => ({
    index: Number(el.getAttribute(WINDOW_INDEX_ATTR)), at: offsetWithin(scroller, el)[axis],
  })).sort((a, b) => a.index - b.index);
  if (items.length < 2) return null;
  const first = items[0]!;
  // A line is the items standing at one offset: the first line drawn is whole, as the run starts on a line.
  const per = items.findIndex((item) => item.at !== first.at);
  if (per <= 0) return null;
  // Across the widest run of lines drawn, so the whole px an offset rounds to costs least.
  const last = items[Math.floor((items.length - 1) / per) * per]!;
  const lines = (last.index - first.index) / per;
  const stride = (last.at - first.at) / lines;
  if (!(stride > 0) || !Number.isFinite(stride)) return null;
  const shape = { stride, lead: first.at - Math.floor(first.index / per) * stride, per };
  const same = Math.abs(shape.stride - was.stride) < 0.01 && Math.abs(shape.lead - was.lead) < 0.01 && shape.per === was.per;
  return same ? was : shape;
}

/** The run that keeps the view at `offset`, `view` long, in the page with a screen past it each side,
 *  or `was` where that already holds the view with half that room to spare. */
function spanFor(count: number, shape: WindowShape, offset: number, view: number, was: Span | null): Span {
  const lines = Math.ceil(count / shape.per);
  const first = Math.max(0, Math.floor((offset - shape.lead) / shape.stride));
  const shown = Math.ceil(view / shape.stride) + 1;
  const spare = Math.ceil(shown * SLACK);
  const lineOf = (index: number) => Math.floor(index / shape.per);
  if (was && was.end <= count && was.start % shape.per === 0) {
    const from = lineOf(was.start), to = Math.ceil(was.end / shape.per);
    const need = { from: Math.max(0, first - Math.floor(spare / 2)), to: Math.min(lines, first + shown + Math.floor(spare / 2)) };
    if (from <= need.from && to >= need.to) return was;
  }
  const from = Math.max(0, Math.min(first, lines) - spare);
  const to = Math.min(lines, first + shown + spare);
  return { start: from * shape.per, end: Math.min(count, to * shape.per) };
}

/** The run `span` widened to whole lines of `per`. */
const onLines = (span: Span, per: number, count: number): Span => ({
  start: Math.floor(span.start / per) * per, end: Math.min(count, Math.ceil(span.end / per) * per),
});

/** `count` items in `scroller` along `axis`; `reset` names the list, so another one starts over. Lines
 *  of another kind (another axis or count to a line, as a grid turning into a row) take over at once,
 *  keeping the run, as those last measured for that kind or else the guess. */
export function useWindowRange(scroller: RefObject<HTMLElement | null>, { count, axis, guess, reset = '' }: {
  count: number; axis: 'x' | 'y'; guess: WindowGuess | null; reset?: string;
}): WindowRange {
  const shape = useRef<WindowShape | null>(guess);
  const kind = `${axis}|${guess?.per ?? 0}`;
  const shapeKind = useRef(kind);
  /** The lines last measured for each kind of this list. */
  const kinds = useRef(new Map<string, WindowShape>());
  const view = useRef<{ offset: number; length: number } | null>(null);
  const [state, setState] = useState<{ reset: string; span: Span }>(() => ({
    reset, span: guess ? spanFor(count, guess, 0, guess.view, null) : { start: 0, end: count },
  }));
  // Another list, or one the page has not laid out, starts from the guess at the list's start.
  let span = state.span;
  if (state.reset !== reset || !shape.current) {
    if (state.reset !== reset) { shape.current = guess; view.current = null; kinds.current.clear(); }
    span = shape.current ? spanFor(count, shape.current, 0, guess?.view ?? 0, null) : { start: 0, end: count };
    if (state.reset !== reset || span.start !== state.span.start || span.end !== state.span.end) setState({ reset, span });
  } else if (shapeKind.current !== kind) {
    shape.current = kinds.current.get(kind) ?? guess;
    span = shape.current ? onLines(span, shape.current.per, count) : { start: 0, end: count };
    if (span.start !== state.span.start || span.end !== state.span.end) setState({ reset, span });
  }
  shapeKind.current = kind;
  const update = (geometry: ScrollGeometry | null, change: 'initial' | 'scroll' | 'content' | 'count') => {
    const el = scroller.current;
    if (!el || !shape.current) return;
    if (geometry) {
      const length = axis === 'x' ? geometry.width : geometry.height;
      // A scroller laid out at no size (hidden, or no layout at all) keeps the run it had.
      if (length <= 0) return;
      view.current = { offset: axis === 'x' ? geometry.left : geometry.top, length };
    }
    if (!view.current) return;
    if (change !== 'scroll') {
      shape.current = measured(el, axis, shape.current) ?? shape.current;
      kinds.current.set(kind, shape.current);
    }
    const at = view.current, lines = shape.current;
    setState((was) => {
      const next = spanFor(count, lines, at.offset, at.length, was.reset === reset ? was.span : null);
      return next.start === was.span.start && next.end === was.span.end && was.reset === reset ? was : { reset, span: next };
    });
  };
  useScrollGeometry(scroller, (geometry, change) => update(geometry, change));
  const recount = useEffectEvent(() => update(null, 'count'));
  useLayoutEffect(() => { recount(); }, [count, reset]);
  const lines = shape.current;
  const sync = () => {
    const el = scroller.current;
    if (el) update(readScrollGeometry(el), 'content');
  };
  if (!lines) return { start: 0, end: count, before: 0, after: 0, mark, at: () => 0, sync };
  const start = Math.min(span.start, count), end = Math.min(span.end, count);
  const total = Math.ceil(count / lines.per);
  return {
    start, end, mark, sync,
    before: (start / lines.per) * lines.stride,
    after: Math.max(0, total - Math.ceil(end / lines.per)) * lines.stride,
    at: (index) => lines.lead + Math.floor(index / lines.per) * lines.stride,
  };
}
