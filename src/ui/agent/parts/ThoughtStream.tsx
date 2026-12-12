/*
 * The model's reasoning as one tape in a window a few lines tall, drawn as the Markdown it writes.
 * Every word that has arrived is laid out at once, so no line rewraps; a soft edge writes the words in
 * along their line at a pace that can be followed, and the window follows the line being written.
 * A model that writes faster than that is sampled: the window turns to a fresh page at its newest
 * paragraph, and the whole text stays in the record.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { followToward, frameDt, seconds, staggerDelay } from '../../design/motion';
import { INK, rgbaOf } from '../../design/tokens';
import { ModelProse } from './model-prose';
import { text } from './text';

/** One line of the window, in px. */
export const THOUGHT_LINE = 21;
/** How much of a long train of thought stays drawn, and the step its start moves by, in characters. */
const KEEP = 1400;
const STEP = 600;
/** The writing quickens once this many characters wait unwritten. */
const CATCH_UP = 75;
/** Once this many characters wait unwritten the window turns to a fresh page. */
const BACKLOG = 900;
/** The soft leading edge of the line being written, in px. */
const SWEEP = 40;
/** The space between two blocks of the words, in px. */
const BLOCK_GAP = 6;
/** A fresh page starts at a block that leaves at least this many characters to write. */
const PAGE_LEAD = 40;
/** Where no block or sentence starts a fresh page, it starts this many characters before the end. */
const PAGE_TAIL = 120;
/** How far the oldest line in view fades as it leaves through the window's top. */
const TOP_FADE = 0.85;
/** In a mask only the alpha counts: any solid colour keeps what it covers. */
const KEPT = INK;

/** The newest part of a long text, from the start of a paragraph. The start moves a whole step at a
 *  time, and only ever above the window, so the lines in view never shift. */
function newestPart(words: string): string {
  if (words.length <= KEEP + STEP) return words;
  const from = Math.floor((words.length - KEEP) / STEP) * STEP;
  const para = words.indexOf('\n\n', from);
  const line = words.indexOf('\n', from);
  const at = para >= 0 && para < from + STEP ? para + 2 : line >= 0 && line < from + STEP ? line + 1 : from;
  return words.slice(at);
}

/** A stream so far, in a form that keeps its shape as more arrives: a word still being spelled waits
 *  for its end, and an emphasis or a code span still open is closed, so no line rewraps and no
 *  delimiter shows as a literal. */
function steady(words: string): string {
  let out = words.replace(/[A-Za-z0-9_'’-]+$/, '');
  const last = out.slice(out.lastIndexOf('\n\n') + 1);
  if ((last.match(/\*\*/g)?.length ?? 0) % 2 === 1) out = out.endsWith('**') ? out.slice(0, -2) : `${out.replace(/\s+$/, '')}**`;
  if ((last.replace(/\*\*/g, '').match(/`/g)?.length ?? 0) % 2 === 1) out = out.endsWith('`') ? out.slice(0, -1) : `${out}\``;
  return out;
}

/** Where the `index`-th character of an element's text stands, in client px. */
function characterBox(el: HTMLElement, index: number): DOMRect | null {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const length = node.textContent?.length ?? 0;
    // A character that draws no box (a line's closing space) is read by the one after it.
    for (let at = Math.max(0, index - seen); at < length; at++) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const box = range.getClientRects()[0];
      if (box && box.height > 0) return box;
    }
    seen += length;
  }
  return null;
}

/** The sentence ends a fresh page may start after. */
const SENTENCE_ENDS = ['。', '！', '？', '；', '：', '. ', '? ', ': '];

/** Where a fresh page starts: the newest block that begins after `at` and leaves a few words to write,
 *  or failing that the newest sentence. */
function pageStart(el: HTMLElement, said: string, at: number): number {
  const latest = said.length - PAGE_LEAD;
  let start = 0;
  let found = -1;
  for (const block of Array.from(el.firstElementChild?.children ?? [])) {
    if (start > at && start <= latest) found = start;
    start += block.textContent?.length ?? 0;
  }
  if (found >= 0) return found;
  const sentence = Math.max(...SENTENCE_ENDS.map((mark) => said.lastIndexOf(mark, latest)));
  return sentence > at ? sentence + 1 : Math.max(at, said.length - PAGE_TAIL);
}

interface Writing {
  /** How far the writing has come, in characters; negative before the first paint. */
  at: number;
  total: number;
  said: string;
  /** How far the window has scrolled, the top of the page in hand, and where the line being written would put the window, in px. */
  offset: number;
  floor: number;
  raw: number;
  /** The text was replaced, so every line moved by what was dropped above the window. */
  moved: boolean;
  fresh: boolean;
  last: number | undefined;
  /** When the page turn in hand began, and whether the writing has moved to the new page. */
  turn: number;
  turned: boolean;
}

export function ThoughtStream({ words, lines, streaming = true }: {
  words: string;
  /** The window's height, in lines. */
  lines: number;
  /** More words may still arrive. */
  streaming?: boolean;
}) {
  const shown = useMemo(() => {
    const part = newestPart(words.trim());
    return streaming ? steady(part) : part;
  }, [words, streaming]);
  const frame = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const still = useReducedMotionConfig() === true;
  const run = useRef<Writing>({ at: -1, total: 0, said: '', offset: 0, raw: 0, floor: 0, moved: false, fresh: true, last: undefined, turn: 0, turned: false });
  useLayoutEffect(() => {
    const box = frame.current;
    const el = inner.current;
    if (!box || !el) return undefined;
    const s = run.current;
    const said = el.textContent ?? '';
    // What is already written when the window opens is readable at once; a text that is replaced keeps as much still to write as it had.
    if (s.at < 0 || still) s.at = said.length;
    else if (!said.startsWith(s.said)) { s.at = Math.max(0, said.length - (s.total - s.at)); s.moved = true; }
    s.said = said;
    s.total = said.length;
    s.at = Math.min(s.at, s.total);
    const height = THOUGHT_LINE * lines;
    const turnMs = seconds('panel.repaint') * 1000;
    const pace = 1 / staggerDelay('panel.thought.write', 1);
    const rush = 1 / staggerDelay('panel.thoughts.stream', 1);
    let raf = 0;
    const paint = (now: number): void => {
      const dt = frameDt(s.last, now);
      s.last = now;
      // The window may stand in a zoomed plane: client px over the window's own px.
      const scale = box.getBoundingClientRect().height / height || 1;
      const base = el.getBoundingClientRect();
      const seat = (r: DOMRect) => ({ top: (r.top - base.top) / scale, bottom: (r.bottom - base.top) / scale, x: (r.left - base.left) / scale });
      // Turning the page: the old one fades, the writing moves to the new page's first line, and that line stands at the window's top.
      let ink = 1;
      if (!s.turn && !still && s.total - s.at > BACKLOG) { s.turn = now; s.turned = false; }
      if (s.turn) {
        const t = (now - s.turn) / turnMs;
        if (t < 1) ink = 1 - t;
        else {
          if (!s.turned) {
            s.at = pageStart(el, s.said, Math.floor(s.at));
            const first = characterBox(el, s.at);
            if (first) { s.floor = Math.max(0, seat(first).top - 1); s.offset = s.floor; }
            s.turned = true;
          }
          ink = Math.min(1, t - 1);
          if (t >= 2) s.turn = 0;
        }
      }
      if (s.at < s.total) {
        const speed = Math.min(rush, pace * Math.max(1, (s.total - s.at) / CATCH_UP));
        s.at = Math.min(s.total, s.at + (speed * dt) / 1000);
      }
      const at = s.at < s.total ? characterBox(el, Math.floor(s.at)) : null;
      const front = at ? seat(at) : { top: base.height / scale - THOUGHT_LINE, bottom: base.height / scale, x: 0 };
      if (at) {
        const mask = `linear-gradient(${KEPT}, ${KEPT}), linear-gradient(to right, ${KEPT} ${Math.max(0, front.x - SWEEP)}px, transparent ${front.x}px)`;
        const size = `100% ${Math.max(0, front.top - 1)}px, 100% ${front.bottom - front.top + 4}px`;
        const place = `0 0, 0 ${front.top - 1}px`;
        Object.assign(el.style, { maskImage: mask, webkitMaskImage: mask, maskSize: size, webkitMaskSize: size, maskPosition: place, webkitMaskPosition: place, maskRepeat: 'no-repeat', webkitMaskRepeat: 'no-repeat' });
      } else Object.assign(el.style, { maskImage: 'none', webkitMaskImage: 'none' });
      const raw = front.bottom + 2 - height;
      if (s.moved) { s.offset = Math.max(0, s.offset + raw - s.raw); s.floor = Math.max(0, s.floor + raw - s.raw); s.moved = false; }
      s.raw = raw;
      s.floor = Math.max(0, Math.min(s.floor, front.top));
      const want = Math.max(s.floor, raw);
      const gap = want - s.offset;
      s.offset = still || s.fresh || gap < 0 || Math.abs(gap) < 0.3 ? want : followToward(s.offset, want, dt, 'panel.thought.follow');
      s.fresh = false;
      el.style.transform = `translateY(${-s.offset}px)`;
      el.style.opacity = `${ink}`;
      const fade = Math.min(1, (s.offset - s.floor) / THOUGHT_LINE);
      const edge = fade > 0 ? `linear-gradient(to bottom, ${rgbaOf(KEPT, 1 - TOP_FADE * fade)}, ${KEPT} ${100 / lines}%)` : 'none';
      Object.assign(box.style, { maskImage: edge, webkitMaskImage: edge });
      if (s.at < s.total || s.offset !== want || s.turn) raf = requestAnimationFrame(paint);
      else s.last = undefined;
    };
    paint(performance.now());
    return () => { cancelAnimationFrame(raf); s.last = undefined; };
  }, [shown, lines, still]);
  return (
    <div ref={frame} data-testid="thought-stream" style={{ position: 'relative', height: THOUGHT_LINE * lines, overflow: 'hidden' }}>
      <div ref={inner} style={{ position: 'absolute', left: 0, right: 0, top: 0, willChange: 'transform' }}>
        <ModelProse text={shown} style={{ ...text.body, lineHeight: `${THOUGHT_LINE}px`, gap: BLOCK_GAP }} />
      </div>
    </div>
  );
}
