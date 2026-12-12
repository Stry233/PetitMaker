/*
 * A loop of eased keyframes over the named parts of one inline svg, played with Web Animations. Every
 * track starts and ends on the still drawing, so a loop let run to its end leaves the drawing exactly
 * as it is with no animation at all. A loop's times are its own data (`design/motion/timeline.ts`) and
 * its curves the set's.
 */
import { CSS_CURVES, type CurveId } from '../../design/motion/curves';

/** A part's offset from the still drawing: box units, degrees, scale, opacity, and the share of a stroke drawn. */
export interface Pose {
  x?: number;
  y?: number;
  r?: number;
  s?: number;
  sx?: number;
  sy?: number;
  o?: number;
  d?: number;
}

/** A pose at a time in seconds; `ease` shapes the move that arrives at it. Two keys at one time are a cut. */
export type Key = readonly [at: number, pose: Pose, ease?: CurveId];

/** One part's keys. `sel` is a part name (`data-p`) or, with any selector punctuation, a selector; `at` is the pivot in the part's own units. */
export interface Track {
  sel: string;
  at?: readonly [number, number];
  keys: readonly Key[];
  /** The pose the part has in the still drawing when its own `transform` attribute gives it one, as a part scaled to nothing does; the keys start and end on it. */
  rest?: Pose;
}

/** One round of a loop: its length in seconds and the tracks that play over it. */
export interface Loop {
  seconds: number;
  tracks: readonly Track[];
}

const REST: Pose = {};
const MOVES = ['x', 'y', 'r', 's', 'sx', 'sy'] as const;

/*
 * The keyframes animate registered numbers and the part's transform and opacity read them. Chrome
 * gives an element whose `transform` or `opacity` is itself animated a layer of its own for as long
 * as the animation lasts, and rasters it, and what is painted after it, differently from the still
 * page: the glyph would soften as its loop starts and sharpen as it ends.
 */
const NUMBERS = { '--glyph-x': 0, '--glyph-y': 0, '--glyph-r': 0, '--glyph-sx': 1, '--glyph-sy': 1, '--glyph-o': 1 } as const;
const TRANSFORM = 'translate(calc(var(--glyph-x) * 1px), calc(var(--glyph-y) * 1px)) rotate(calc(var(--glyph-r) * 1deg)) scale(var(--glyph-sx), var(--glyph-sy))';
const OPACITY = 'var(--glyph-o)';

let registered: boolean | null = null;
/** Whether the numbers are registered, so they tween; without `registerProperty` the transform is animated directly. */
function numbersTween(): boolean {
  if (registered !== null) return registered;
  registered = typeof CSS !== 'undefined' && 'registerProperty' in CSS;
  if (registered) {
    for (const [name, initial] of Object.entries(NUMBERS)) {
      try {
        CSS.registerProperty({ name, syntax: '<number>', inherits: false, initialValue: String(initial) });
      } catch {
        // Registered already by another copy of this module on the page.
      }
    }
  }
  return registered;
}

const numbersOf = (p: Pose): Record<string, number> => ({ '--glyph-x': p.x ?? 0, '--glyph-y': p.y ?? 0, '--glyph-r': p.r ?? 0, '--glyph-sx': p.sx ?? p.s ?? 1, '--glyph-sy': p.sy ?? p.s ?? 1 });
const transformOf = (p: Pose): string => `translate(${p.x ?? 0}px, ${p.y ?? 0}px) rotate(${p.r ?? 0}deg) scale(${p.sx ?? p.s ?? 1}, ${p.sy ?? p.s ?? 1})`;

/** The track's keys closed on the still drawing at both ends. */
function closed(track: Track, seconds: number): Key[] {
  const rest = track.rest ?? REST;
  const keys = [...track.keys];
  if (keys[0]![0] > 0) keys.unshift([0, rest]);
  const last = keys[keys.length - 1]!;
  if (last[0] < seconds || Object.keys(last[1]).length > 0) keys.push([seconds, rest]);
  return keys;
}

/** A track's keyframes for one element, and whether they move it and fade it. */
function framesOf(track: Track, seconds: number, el: SVGElement): { frames: Keyframe[]; moves: boolean; fades: boolean } {
  const keys = closed(track, seconds);
  const moves = keys.some(([, p]) => MOVES.some((n) => p[n] !== undefined));
  const fades = keys.some(([, p]) => p.o !== undefined);
  const draws = keys.some(([, p]) => p.d !== undefined);
  let length = 0;
  let cap = 0;
  if (draws) {
    const stroke = el instanceof SVGGeometryElement ? el : el.querySelector<SVGGeometryElement>('path');
    length = stroke?.getTotalLength() ?? 0;
    // A round cap reaches half the stroke's width past the dash's end, so an undrawn stroke starts that far back.
    cap = Number(stroke?.getAttribute('stroke-width') ?? 0) / 2 + 0.3;
  }
  const span = length + 4;
  const tween = numbersTween();
  const frames = keys.map(([at, p], i) => {
    const frame: Keyframe = { offset: Math.min(1, at / seconds), easing: CSS_CURVES[keys[i + 1]?.[2] ?? 'swing'] };
    if (moves && tween) Object.assign(frame, numbersOf(p));
    else if (moves) frame.transform = transformOf(p);
    if (fades) frame[tween ? '--glyph-o' : 'opacity'] = p.o ?? 1;
    if (draws) {
      const share = p.d ?? 1;
      frame.strokeDasharray = `${span} ${span}`;
      frame.strokeDashoffset = span - share * length + (1 - share) * cap;
    }
    return frame;
  });
  return { frames, moves: moves && tween, fades: fades && tween };
}

const selectorOf = (sel: string): string => (/[\s[\]>.#*:]/.test(sel) ? sel : `[data-p="${sel}"]`);

/** One loop playing over the parts under `root`, round after round. */
export class LoopRun {
  private readonly anims: Animation[] = [];
  private readonly parts: SVGElement[] = [];
  private live = true;

  constructor(
    root: Element,
    readonly loop: Loop,
    delay = 0,
  ) {
    for (const track of loop.tracks) {
      const [ox, oy] = track.at ?? [12, 12];
      for (const el of root.querySelectorAll<SVGElement>(selectorOf(track.sel))) {
        const { frames, moves, fades } = framesOf(track, loop.seconds, el);
        el.style.transformOrigin = `${ox}px ${oy}px`;
        if (moves) el.style.transform = TRANSFORM;
        if (fades) el.style.opacity = OPACITY;
        // The style's transform replaces the attribute's, so outside the animation's own time the numbers must hold the rest pose.
        if (track.rest) {
          if (moves) for (const [name, value] of Object.entries(numbersOf(track.rest))) el.style.setProperty(name, String(value));
          else el.style.transform = transformOf(track.rest);
        }
        this.parts.push(el);
        this.anims.push(el.animate(frames, { duration: loop.seconds * 1000, iterations: Infinity, delay: Math.max(0, delay) * 1000 }));
      }
    }
  }

  /** False once the loop has ended or was cancelled; a new run is needed to move again. */
  get running(): boolean {
    return this.live;
  }

  /** Lets the round in hand play on to its end, the still drawing, and resolves there. */
  settle(): Promise<void> {
    const ends: Promise<unknown>[] = [];
    for (const a of this.anims) {
      const now = a.effect?.getComputedTiming().currentIteration;
      // Before its delay is over a part has not left the still drawing; a cancelled animation's `finished` never resolves.
      if (now == null) {
        a.cancel();
        continue;
      }
      a.effect?.updateTiming({ iterations: now + 1 });
      ends.push(a.finished);
    }
    return Promise.allSettled(ends).then(() => this.clear());
  }

  /** Keeps a settling loop going. */
  resume(): void {
    for (const a of this.anims) a.effect?.updateTiming({ iterations: Infinity });
  }

  cancel(): void {
    for (const a of this.anims) a.cancel();
    this.clear();
  }

  private clear(): void {
    if (!this.live) return;
    this.live = false;
    for (const el of this.parts) for (const name of ['transform-origin', 'transform', 'opacity', ...Object.keys(NUMBERS)]) el.style.removeProperty(name);
  }
}
