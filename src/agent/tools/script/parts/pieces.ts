/**
 * What the pieces of a place share: their openings, the one result a piece hands back, the draws fixed by the job's
 * materials, planting in groups and the stair a way needs across a step.
 */
import type { Rotation } from '../../../../core/model/types';
import { findTrait } from '../../../../core/model/catalog/traits';
import { getPlaceableWhere } from '../../../../state/catalog/catalog';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome, skippedText } from '../outcome';
import { SIDE_WORDS, type Side } from '../sides';
import type { KitContext } from '../context';
import type { Items } from './items';
import type { Reading } from './reading';
import type { Writes } from './writes';

/** What every piece is built on: the run's context, the catalogue readers, the ground readers and the plain writes. */
export interface KitBase { ctx: KitContext; items: Items; reading: Reading; writes: Writes }

/** Cells a stair and its landing take outward from the edge of raised ground. */
export const STAIR_RUN = 5;

// Pieces: parts of a place built whole and symmetric about their own middle, from the job's palette.
// Every piece that encloses keeps an opening and every piece that rises gets its stair, by construction.
export interface Gate { side: Side; rect: Rect; wide: number }

/** The shared parts of one run's pieces. */
export function createPieces(base: KitBase) {
  const { framed, region } = base.ctx;
  const { palette, fits } = base.items;
  const { open, firm, at, sites } = base.reading;
  const { plant, put } = base.writes;

  /** A piece's openings as a list a script can loop over, each also reached by its side's name. */
  const gateList = (gates: readonly Gate[]): Gate[] => Object.assign([...gates], Object.fromEntries(gates.map((g) => [g.side, g])));
  /** The cell a route toward the gate is aimed at so its band covers the gate: an even band widens toward +x, and toward the left of an east or west travel. */
  const aim = (g: Gate): Cell => {
    if (g.wide % 2 === 1) return { x: g.rect.cx, y: g.rect.cy };
    return g.side === 'west' ? { x: g.rect.x1, y: g.rect.y2 } : { x: g.rect.x1, y: g.rect.y1 };
  };

  const sidesOf = (words: unknown, fallback: Side[]): Side[] => {
    const list = words === undefined || words === null ? [] : Array.isArray(words) ? words : [words];
    const sides = list.map((w) => SIDE_WORDS[String(w).toLowerCase()]).filter((v): v is Side => v !== undefined);
    return sides.length > 0 ? [...new Set(sides)] : fallback;
  };
  /** The opening in the middle of a side of `r`: two cells wide where the side is even, three where it is odd, so it sits on the centre line. */
  function gateOf(r: Rect, side: Side, width?: number): Gate {
    const along = side === 'north' || side === 'south' ? r.w : r.h;
    const wide = Math.min(along, width ?? (along % 2 === 0 ? 2 : 3));
    const from = Math.floor((along - wide) / 2);
    const rect = side === 'north' ? new Rect(r.x1 + from, r.y1, r.x1 + from + wide - 1, r.y1)
      : side === 'south' ? new Rect(r.x1 + from, r.y2, r.x1 + from + wide - 1, r.y2)
        : side === 'west' ? new Rect(r.x1, r.y1 + from, r.x1, r.y1 + from + wide - 1)
          : new Rect(r.x2, r.y1 + from, r.x2, r.y1 + from + wide - 1);
    return { side, rect: framed(rect), wide };
  }
  const piece = (name: string, r: Rect, parts: readonly Outcome[], says: string, extra: Record<string, unknown>): Outcome => {
    const skipped = parts.flatMap((p) => p.skipped);
    return new Outcome({ ok: parts.some((p) => p.ok), done: parts.reduce((n, p) => n + p.done, 0), skipped, text: `${name} ${r.toString()}: ${says}${skippedText(skipped)}`, rect: r, ...extra });
  };
  /** The side of `r` that looks toward `what`: a side word, or a Rect, a plan (its walk) or a cell lying off that side. */
  const sideToward = (r: Rect, what: unknown): Side | undefined => {
    const word = typeof what === 'string' ? SIDE_WORDS[what.toLowerCase()] : undefined;
    if (word) return word;
    const held = what as { walk?: unknown; rect?: unknown; x?: unknown; y?: unknown } | null | undefined;
    const to = what instanceof Rect ? what : held && held.walk instanceof Rect ? held.walk : held && held.rect instanceof Rect ? held.rect
      : held && typeof held.x === 'number' && typeof held.y === 'number' ? new Rect(held.x, held.y, held.x, held.y) : null;
    if (!to) return undefined;
    // How far the nearest point of it lies off each way, so a long walk beside the ground counts as beside it.
    const dx = to.x1 > r.x2 ? to.x1 - r.x2 : to.x2 < r.x1 ? to.x2 - r.x1 : 0, dy = to.y1 > r.y2 ? to.y1 - r.y2 : to.y2 < r.y1 ? to.y2 - r.y1 : 0;
    if (dx === 0 && dy === 0) return undefined;
    return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : (dy > 0 ? 'south' : 'north');
  };

  /** A number fixed by the job's materials, so the pieces of two jobs on one order take different forms and one job's stay the same. */
  const turnOf = ((): number => {
    let n = 0;
    for (const ch of [palette.main, palette.accent, palette.flowers[0] ?? '', palette.trees[0] ?? ''].join('|')) n = (n * 31 + ch.charCodeAt(0)) % 9973;
    return n;
  })();
  const streamFrom = (seed: number): (() => number) => {
    let a = Math.imul(seed + 1, 2654435761) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /** A stream of numbers fixed by the job's materials: two jobs on one order differ, and one job's scripts agree. */
  const rand = streamFrom(turnOf);
  /** A stream fixed by the job and a key, so two parts of one size are given one form and stand as a matched pair. */
  const streamOf = (key: string): (() => number) => {
    let n = turnOf;
    for (const ch of key) n = (n * 31 + ch.charCodeAt(0)) % 9973;
    return streamFrom(n);
  };
  /** The accent one floor is marked in: the job's accents in turn by the floor's size, so floors of two sizes differ and a matched pair takes one. */
  const accentOf = (r: Rect): string => {
    const kinds = palette.accents.length > 0 ? palette.accents : [palette.accent];
    return kinds[(r.w * 7 + r.h * 13 + turnOf) % kinds.length]!;
  };
  /** A rectangle whose middle line is the line of the place, for acrossLine. */
  const lineBox = (line: { upright: boolean; mid2: number }): Rect => (line.upright ? new Rect(0, 0, line.mid2 - 1, 0) : new Rect(0, 0, 0, line.mid2 - 1));
  /** A tree with a flower at each of the two cells beside it, where the ground is free: planting as a group. */
  async function clump(at0: Cell, beside: readonly Cell[], level: unknown, n: number): Promise<Outcome[]> {
    const tree = palette.trees[n % Math.max(1, palette.trees.length)], flower = palette.flowers[n % Math.max(1, palette.flowers.length)];
    const parts: Outcome[] = [];
    const legal = (id: string, c: Cell): boolean => open(c, level) && fits(id, new Rect(c.x, c.y, c.x, c.y)).length > 0;
    if (tree && legal(tree, at0)) parts.push(await plant([at0], tree));
    const low = flower ? beside.filter((c) => legal(flower, c)) : [];
    if (flower && low.length > 0) parts.push(await plant(low, flower));
    return parts;
  }

  /** Whether open level ground lies beyond `c`, a cell on the rim of `r`: dry, whole and on its own level, so only a fence closes the place there. */
  const openBeyond = (c: Cell, r: Rect): boolean => {
    const level = at(c).level;
    const beyond: Cell[] = [];
    if (c.x === r.x1) beyond.push({ x: c.x - 1, y: c.y });
    if (c.x === r.x2) beyond.push({ x: c.x + 1, y: c.y });
    if (c.y === r.y1) beyond.push({ x: c.x, y: c.y - 1 });
    if (c.y === r.y2) beyond.push({ x: c.x, y: c.y + 1 });
    return beyond.some((o) => firm(o, level));
  };
  /** The rim cells of `r` on the sides named, or its whole rim. */
  const rimOf = (r: Rect, sides?: readonly Side[]): Cell[] => (!sides ? r.ring(1) : r.ring(1).filter((c) => sides.some((side) =>
    (side === 'north' ? c.y === r.y1 : side === 'south' ? c.y === r.y2 : side === 'west' ? c.x === r.x1 : c.x === r.x2))));
  /**
   * The gate of the fence `id` on each opening in the rim of `r` that paving crosses and that is as wide as the gate, where the
   * catalogue has a gate that joins that fence: the way in through a fence then reads as a gate.
   */
  async function gatesIn(r: Rect, id: string, sides?: readonly Side[]): Promise<Outcome[]> {
    const gate = getPlaceableWhere((i) => findTrait(i, 'joinsAtEnds')?.item === id)[0];
    if (!gate) return [];
    const long = Math.max(gate.width, gate.height);
    const made: Outcome[] = [];
    for (const side of sides ?? (['north', 'south', 'west', 'east'] as const)) {
      const along = side === 'north' || side === 'south';
      const line = rimOf(r, [side]).sort((a, b) => (along ? a.x - b.x : a.y - b.y));
      const crossed = (c: Cell): boolean => { const a = at(c); return a.paving !== null && a.object === null; };
      for (let i = 0; i < line.length; i++) {
        if (!crossed(line[i]!)) continue;
        let j = i;
        while (j + 1 < line.length && crossed(line[j + 1]!)) j++;
        const first = line[i]!, fenced = (c: Cell | undefined): boolean => c !== undefined && at(c).object === id;
        // Only an opening of the gate's own width with the fence at both ends takes one.
        if (j - i + 1 === long && fenced(line[i - 1]) && fenced(line[j + 1])) {
          const rot: Rotation = (gate.width >= gate.height) === along ? 0 : 90;
          const span = along ? new Rect(first.x, first.y, first.x + long - 1, first.y) : new Rect(first.x, first.y, first.x, first.y + long - 1);
          if (fits(gate.id, span, { rot }).some((p0) => p0.x === first.x && p0.y === first.y)) made.push(await put(gate.id, first, { rot }));
        }
        i = j;
      }
    }
    return made.filter((g) => g.ok);
  }

  /**
   * A fence line on the free cells of `cells`: the edge a place is held by. With `within`, the rim of that rectangle is fenced only
   * where open level ground lies beyond it, since a step or water closes a side already, and its paved openings take the fence's gate.
   */
  async function edgeLine(cells: readonly Cell[], level: unknown, opts: { id?: string | null; within?: Rect } = {}): Promise<Outcome[]> {
    const id = opts.id === undefined ? palette.fence : opts.id;
    const within = opts.within;
    const line = id ? cells.filter((c) => open(c, level) && (!within || openBeyond(c, within))) : [];
    if (!id || line.length === 0) return [];
    const laid = await plant(line, id);
    return [laid, ...(within ? await gatesIn(within, id) : [])];
  }
  /** A stair where a step in the ground lies across an opening: the stair the ground offers there, on the opening's own cells. */
  async function stairAcross(cells: readonly Cell[]): Promise<Outcome | null> {
    const steps = cells.filter((c) => at(c).edge === 'step' && at(c).object === null);
    const box = boundsOf(steps);
    if (!box) return null;
    const found = await sites('ramp', new Rect(box.x1 - 4, box.y1 - 2, box.x2 + 4, box.y2 + 2).intersect(region) ?? box);
    const id = /\) ?([\w-]+):/.exec(found[0]?.text ?? '')?.[1];
    if (!id) return null;
    const first = [...steps].sort((a, b) => a.y - b.y || a.x - b.x)[0]!;
    for (const c of [first, ...found.filter((f) => box.grow(1).contains(f.x, f.y))]) {
      const made = await put(id, c.x, c.y);
      if (made.ok) return made;
    }
    return null;
  }

  return {
    gateList, aim, sidesOf, gateOf, piece, sideToward, turnOf, rand, streamOf, lineBox, accentOf, clump, edgeLine, openBeyond, rimOf, gatesIn, stairAcross,
  };
}

export type Pieces = ReturnType<typeof createPieces>;
