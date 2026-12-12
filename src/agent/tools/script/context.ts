/**
 * What one run hands every part of the kit: the job's dependencies and session, the selection as a rectangle with the
 * reading of a script's arguments against it, and the run's one way to a tool.
 */
import type { MacroCoord } from '../../../core/model/types';
import type { HistoryEntry } from '../../../core/commands/command-apply';
import { regionBounds } from '../../../core/grid/rect';
import { isBuildableZone } from '../../../core/game/zones';
import type { AgentToolDeps, ScriptSession } from '../deps';
import type { ToolResult } from '../spec';
import { regionGuard } from '../stroke';
import { Rect, boundsOf, cellsOf, type Cell } from './kit';
import { Outcome, show } from './outcome';

/** One nested tool call as the run's result and the loop's counters read it. */
export interface NestedCall {
  name: string;
  write: boolean;
  /** A write that left edits on the map. */
  landed: boolean;
  failed: boolean;
  cells: number;
  objects: number;
  /** The catalog ids the call named. */
  items: string[];
  /** The history entries a write left, by which the run's result reads what became of it. */
  entries?: readonly HistoryEntry[];
  /** The job's gate held the call back for the plan the job owes. */
  withheld?: true;
  /** The job's gate ended the run at this call, which never ran. */
  halted?: true;
}

/** The selection of a run, and what a script passes read against it: cells, a rectangle or one cell. */
export function readFrame(deps: AgentToolDeps) {
  const state = () => deps.getState();
  const guard = () => regionGuard(deps);

  /** The user's selection as a rectangle, else the bounds of the buildable ground. */
  const region = ((): Rect => {
    const b = regionBounds(deps.getRegion());
    if (b) return new Rect(b.x1, b.y1, b.x2, b.y2);
    const cells: MacroCoord[] = [];
    const { width, height } = state().template;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isBuildableZone(state().cells[y]![x]!.zone)) cells.push({ x, y });
    return boundsOf(cells) ?? new Rect(0, 0, width - 1, height - 1);
  })();
  region.frame = region;
  /** With nothing selected the frame is the whole buildable ground, which no pair is meant to mirror across. */
  const selected = regionBounds(deps.getRegion()) !== null;
  /** What a rectangle's mirror image is taken within: the one named, else the selection it was cut from, else itself. */
  const mirrorFrame = (r: Rect, within: unknown): Rect => (within instanceof Rect ? within : selected ? r.frame ?? region : r);
  /** A rectangle the kit hands back, mirroring within the selection like those cut from it. */
  const framed = <T extends Rect | null>(r: T): T => { if (r && !r.frame && Object.isExtensible(r)) r.frame = region; return r; };
  /** The cells an argument names; an outcome stands for the rectangle it made. */
  const cellsIn = (target: unknown): Cell[] => {
    if (target instanceof Outcome) {
      const made = [target.water, target.top, target.rect, target.lower].find((r) => r instanceof Rect);
      if (!made) throw new Error(`the result passed made no rectangle ("${target.line.slice(0, 80)}"); pass a Rect, or read its .text to see why it made none`);
      return (made as Rect).cells();
    }
    // What holds a rectangle stands for it: a gate, an opening, a part of a plan.
    const held = typeof target === 'object' && target !== null && !Array.isArray(target) && !(target instanceof Rect) ? (target as { rect?: unknown }).rect : undefined;
    if (held instanceof Rect) return held.cells();
    if (held !== undefined && held !== null && typeof held === 'object') return cellsOf(held);
    if (target === undefined || target === null) throw new Error(`expected a Rect or cells, got ${String(target)}: the value passed does not exist, so print what the call before returned`);
    if (Array.isArray(target) && target.length > 0 && target.every((t) => t instanceof Rect || t instanceof Outcome)) return target.flatMap((t) => cellsIn(t));
    return cellsOf(target);
  };
  const rectOf = (target: unknown, what: string): Rect => {
    const b = boundsOf(cellsIn(target));
    if (!b) throw new Error(`${what} needs a rectangle`);
    return framed(b);
  };
  const boundsFor = (target: unknown, what: string): Rect => {
    const made = target instanceof Outcome && target.rect instanceof Rect ? target.rect : boundsOf(cellsIn(target));
    if (!made) throw new Error(`${what} needs a Rect`);
    return framed(made);
  };
  /** The rectangle two opposite cells span. */
  const span = (a: Cell, b: Cell): Rect => framed(new Rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)));
  const pointOf = (v: unknown, what: string): Cell => {
    if (v instanceof Rect) return { x: Math.floor(v.cx), y: Math.floor(v.cy) };
    // What a put or a piece returned stands for where a path ends on it: a house's path end, a thing's own cell, an opening's or a floor's middle.
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as Cell).x !== 'number') {
      const held = v as { front?: unknown; foot?: unknown; head?: unknown; at?: unknown; rect?: unknown; centre?: unknown };
      if (held.foot instanceof Rect && held.head instanceof Rect) throw new Error(`${what}: a stair has two ends, so pass its .foot or its .head`);
      const end = [held.front, held.at, held.rect, held.centre].find((e) => e instanceof Rect || (typeof e === 'object' && e !== null && typeof (e as Cell).x === 'number'));
      if (end !== undefined) return pointOf(end, what);
    }
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && (typeof (v as Cell).x !== 'number' || typeof (v as Cell).y !== 'number')) {
      throw new Error(`${what} must be one cell {x,y} with both numbers, [x,y] or a Rect (its centre); got ${show(v).slice(0, 80)}`);
    }
    const box = boundsOf(cellsIn(v));
    if (!box) throw new Error(`${what} must be one cell {x,y}, [x,y] or a Rect (its centre)`);
    return { x: Math.floor(box.cx), y: Math.floor(box.cy) };
  };

  return { state, guard, region, selected, mirrorFrame, framed, cellsIn, rectOf, boundsFor, span, pointOf };
}

/** What a part of the kit is given of the run it works in. */
export interface KitContext extends ReturnType<typeof readFrame> {
  deps: AgentToolDeps;
  session: ScriptSession;
  /** One tool call, counted and filed; `kit` marks a call a kit function makes for the script. */
  invoke(name: string, given: Record<string, unknown>, kit?: boolean): Promise<ToolResult>;
  /** The calls the run has made, the newest last. */
  journal: readonly NestedCall[];
  /** Tells the run its script read the map, which stands for a check of the writes before it. */
  looked(): void;
}
