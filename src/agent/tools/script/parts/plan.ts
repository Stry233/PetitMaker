/**
 * A place of several parts laid out on one line: the ground across the far end, the walk up to it and the grounds in
 * matched pairs either side, planned from the site as it stands.
 */
import { DOOR_ROTATION, ROTATION_FACING } from '../../../../core/grid/directions';
import { getOfferedItem } from '../../../../state/catalog/catalog';
import { hasGate } from '../../../../state/objects/object-geometry';
import { hasFront } from '../../reading/serialize';
import { Rect, type Cell } from '../kit';
import { OPPOSITE, type Side } from '../sides';
import type { Entry } from './reading';
import { STAIR_RUN, type KitBase, type Pieces } from './pieces';

interface Plan extends Array<Rect> { head: Rect; middle: Rect | null; twins: [Rect, Rect][]; walk: Rect | null; front: Side; back: Side; text: string }

/** The planner of one run. */
export function createPlan(base: KitBase, pieces: Pieces) {
  const { boundsFor, region, session, framed, selected } = base.ctx;
  const { footprint } = base.items;
  const { arrival, frontOf, entries, at } = base.reading;
  const { streamOf } = pieces;

  /**
   * `target` laid out on the line that runs in from where a visitor arrives: the head across the far end, a walk up the line,
   * grounds in matched pairs either side of it and, for an odd count, one ground on the line itself. The shares differ from job to job.
   */
  function parts(target: unknown, n: number = 3, opts: { gap?: number; main?: string } = {}, turned: string = ''): Plan {
    const asked = boundsFor(target, 'parts');
    // A large main thing that cannot be turned shows its front the way everything faces unturned, so the place is composed from that side
    // and the head lies across the opposite one; else from where a visitor arrives.
    const chief = opts.main ? getOfferedItem(opts.main) : undefined;
    const turns: boolean = hasFront(chief);
    const fixed = chief !== undefined && !turns && chief.width * chief.height >= 16;
    const came = arrival(region);
    if (opts.main !== undefined && turned === '') session.front = fixed ? ROTATION_FACING[0] as Side : undefined;
    const front = frontOf(), back = OPPOSITE[front], upright = front === 'south' || front === 'north';
    // The line of the place is the middle line of an arriving path (a path, not a floor's edge) where one comes in near the middle of the front, so the walk runs on from it;
    // else the ground gives up one cell across where the main thing's width and its own differ in parity, so that thing can stand on the line.
    const r0 = ((): Rect => {
      const lo = upright ? asked.x1 : asked.y1, hi = upright ? asked.x2 : asked.y2;
      const cut = (a: number, b: number): Rect => (upright ? new Rect(a, asked.y1, b, asked.y2) : new Rect(asked.x1, a, asked.x2, b));
      const mid2 = (e: Entry): number => (upright ? e.rect.x1 + e.rect.x2 : e.rect.y1 + e.rect.y2);
      const way = entries().filter((e) => e.side === front && e.wide <= 4).sort((a, b) => Math.abs(mid2(a) - lo - hi) - Math.abs(mid2(b) - lo - hi))[0];
      if (way) {
        const c2 = mid2(way);
        const span = Math.min(c2 - 2 * lo, 2 * hi - c2);
        // No more than three cells are given up on one side for it.
        if (Math.abs(c2 - lo - hi) <= 6 && span >= 16) return cut((c2 - span) / 2, (c2 + span) / 2);
      }
      const item = opts.main ? getOfferedItem(opts.main) : undefined;
      if (item) {
        const f = footprint(item.id, 0, 0, hasGate(item) ? DOOR_ROTATION[front] : 0);
        if ((upright ? f.w : f.h) % 2 !== (hi - lo + 1) % 2) return cut(lo, hi - 1);
      }
      return asked;
    })();
    // The level a cell offers a plan: dry ground that is no bank or step, else nothing.
    const levelAt = (c: Cell): number | null => { const s = at(c); return s.water === null && typeof s.level === 'number' ? s.level : null; };
    // Water or a drop along a side is left outside the plan, the same on both sides so the line stays where it is.
    const r = ((): Rect => {
      const dry = (line: Rect): number => line.cells().filter((c) => levelAt(c) !== null).length / Math.max(1, line.cells().length);
      let t = r0;
      for (let k = 0; k < 4 && (upright ? t.w : t.h) > 16; k++) {
        const first = upright ? new Rect(t.x1, t.y1, t.x1, t.y2) : new Rect(t.x1, t.y1, t.x2, t.y1);
        const last = upright ? new Rect(t.x2, t.y1, t.x2, t.y2) : new Rect(t.x1, t.y2, t.x2, t.y2);
        if (Math.min(dry(first), dry(last)) >= 0.5) break;
        t = upright ? new Rect(t.x1 + 1, t.y1, t.x2 - 1, t.y2) : new Rect(t.x1, t.y1 + 1, t.x2, t.y2 - 1);
      }
      return t;
    })();
    const W = upright ? r.w : r.h, D = upright ? r.h : r.w;
    session.line = { upright, mid2: upright ? r.x1 + r.x2 + 1 : r.y1 + r.y2 + 1 };
    // Local cells: a across from the left or top, d in from the front.
    const box = (a1: number, d1: number, a2: number, d2: number): Rect => {
      const lo = (d: number): number => (front === 'south' ? r.y2 - d : front === 'north' ? r.y1 + d : front === 'east' ? r.x2 - d : r.x1 + d);
      const [p, q] = [lo(d1), lo(d2)];
      return framed(upright ? new Rect(r.x1 + a1, Math.min(p, q), r.x1 + a2, Math.max(p, q)) : new Rect(Math.min(p, q), r.y1 + a1, Math.max(p, q), r.y1 + a2));
    };
    const plan = (list: Rect[], extra: Omit<Plan, keyof Rect[]>): Plan => Object.assign(list, extra, { toString: () => extra.text }) as Plan;
    const count = Math.max(1, Math.min(7, Math.round(n)));
    const next = streamOf(`parts ${W}x${D} ${count}`);
    // A site that is stepped across the line, or has water in it, is planned from what is there: each stretch of one level gives a
    // matched pair of grounds either side of the line, both dry and on that level, and the farthest gives the head across the line.
    const localLevel = (a: number, d: number): number | null => { const b = box(a, d, a, d); return levelAt({ x: b.x1, y: b.y1 }); };
    const lv: (number | null)[][] = Array.from({ length: D }, (_, d) => Array.from({ length: W }, (_, a) => localLevel(a, d)));
    const modeOf = (values: readonly (number | null)[]): [number, number] | undefined => {
      const m = new Map<number, number>();
      for (const v of values) if (v !== null) m.set(v, (m.get(v) ?? 0) + 1);
      return [...m.entries()].sort((x, y) => y[1] - x[1])[0];
    };
    const common = modeOf(lv.flat());
    if (count > 1 && D >= 18 && W >= 12 && (!common || common[1] / (W * D) < 0.9)) {
      // Ground that steps the other way is composed up its steps from the low side, whatever side a path arrives at.
      if (turned === '') {
        const oneLevel = (l: Rect): number => { const m = modeOf(l.cells().map(levelAt)); return m ? m[1] / l.cells().length : 0; };
        const share = (lines: Rect[]): number => lines.reduce((sum, l) => sum + oneLevel(l), 0) / lines.length;
        const rowsOf = Array.from({ length: r.h }, (_, k) => new Rect(r.x1, r.y1 + k, r.x2, r.y1 + k));
        const colsOf = Array.from({ length: r.w }, (_, k) => new Rect(r.x1 + k, r.y1, r.x1 + k, r.y2));
        const [mine, other] = upright ? [share(rowsOf), share(colsOf)] : [share(colsOf), share(rowsOf)];
        if (other >= 0.6 && other - mine >= 0.15) {
          const lines = upright ? colsOf : rowsOf;
          const mean = (ls: Rect[]): number => {
            const v = ls.flatMap((l) => l.cells().map(levelAt)).filter((x): x is number => x !== null);
            return v.reduce((x, y) => x + y, 0) / Math.max(1, v.length);
          };
          const lowFirst = mean(lines.slice(0, 4)) <= mean(lines.slice(-4));
          session.front = upright ? (lowFirst ? 'west' : 'east') : (lowFirst ? 'north' : 'south');
          return parts(target, n, opts, `the ground climbs from the ${session.front}, so the place is composed from the ${session.front} up its steps, and a path that arrives elsewhere is joined to the walk; `);
        }
      }
      const tw = W % 2 === 1 ? 3 : 2, t1 = (W - tw) / 2;
      const stretches: { d1: number; d2: number; level: number }[] = [];
      for (let d = 0; d < D; d++) {
        const m = modeOf(lv[d]!);
        if (!m || m[1] / W < 0.4) continue;
        const last = stretches[stretches.length - 1];
        if (last && last.level === m[0] && last.d2 === d - 1) last.d2 = d; else stretches.push({ d1: d, d2: d, level: m[0] });
      }
      const good = (a: number, d: number, level: number): boolean => lv[d]![a] === level && lv[d]![W - 1 - a] === level;
      type Cut = { a1: number; a2: number; d1: number; d2: number };
      // The largest rectangle of cells that are good with their image across the line: across the line itself, or within the columns given on one side of it.
      const biggest = (within: Cut, level: number, across: boolean, least: [number, number]): Cut | null => {
        const { a1, a2, d1, d2 } = within;
        let best: Cut | null = null, area = 0;
        for (let top = d1; top <= d2; top++) {
          const keep = Array.from({ length: W }, (_, a) => a >= a1 && a <= a2);
          for (let bot = top; bot <= d2; bot++) {
            for (let a = a1; a <= a2; a++) if (keep[a] && !good(a, bot, level)) keep[a] = false;
            let lo = -1, hi = -1;
            if (across) {
              if (!keep.slice(t1, t1 + tw).every(Boolean)) break;
              lo = t1; while (lo - 1 >= a1 && keep[lo - 1]) lo--;
              hi = W - 1 - lo;
            } else {
              for (let a = a1, from = -1; a <= a2 + 1; a++) {
                if (a <= a2 && keep[a]) { if (from < 0) from = a; continue; }
                if (from >= 0 && a - from > hi - lo + 1) { lo = from; hi = a - 1; }
                from = -1;
              }
              if (lo < 0) break;
            }
            const wide = hi - lo + 1, deep = bot - top + 1;
            if (wide >= least[0] && deep >= least[1] && wide * deep > area) { area = wide * deep; best = { a1: lo, a2: hi, d1: top, d2: bot }; }
          }
        }
        return best;
      };
      const wetLine = lv.flatMap((row) => row.slice(t1, t1 + tw)).filter((v) => v === null).length / (D * tw) > 0.3;
      const usable = stretches.filter((b) => b.d2 - b.d1 + 1 >= 6);
      const far = usable[usable.length - 1];
      const mainDeep = chief ? ((): number => { const f = footprint(chief.id, 0, 0, turns ? DOOR_ROTATION[front] : 0); return upright ? f.h : f.w; })() : 5;
      let head: Rect | null = null, headLow = D;
      if (far && !wetLine) {
        const from = Math.max(far.d1, far.d2 - Math.max(mainDeep + 6, Math.round(D * 0.4)) + 1);
        const cut = biggest({ a1: 0, a2: W - 1, d1: from, d2: far.d2 }, far.level, true, [9, Math.min(far.d2 - from + 1, mainDeep + 2)]);
        if (cut) { head = box(cut.a1, cut.d1, cut.a2, cut.d2); headLow = cut.d1; }
      }
      const twins: [Rect, Rect][] = [];
      for (const b of [...usable].reverse()) {
        const d1 = b.d1 + (b === usable[0] ? 0 : 1), d2 = Math.min(b.d2 - (b === far ? 0 : 1), b === far ? headLow - 3 : D);
        const runs: [number, number][] = d2 - d1 + 1 >= 17 ? [[Math.ceil((d1 + d2) / 2) + 1, d2], [d1, Math.ceil((d1 + d2) / 2) - 2]] : [[d1, d2]];
        for (const [x1, x2] of runs) {
          const cut = x2 - x1 + 1 >= 4 ? biggest({ a1: 0, a2: t1 - (wetLine ? 1 : 2), d1: x1, d2: x2 }, b.level, false, [5, 4]) : null;
          if (cut && twins.length < 3) twins.push([box(cut.a1, cut.d1, cut.a2, cut.d2), box(W - 1 - cut.a2, cut.d1, W - 1 - cut.a1, cut.d2)]);
        }
      }
      if (head || twins.length > 0) {
        const top = head ?? twins[0]![0];
        const strip = box(t1, 0, t1 + tw - 1, Math.max(0, headLow - 1));
        const walk = wetLine ? null : framed({
          south: new Rect(strip.x1, strip.y1, strip.x2, region.y2), north: new Rect(strip.x1, region.y1, strip.x2, strip.y2),
          west: new Rect(region.x1, strip.y1, strip.x2, strip.y2), east: new Rect(strip.x1, strip.y1, region.x2, strip.y2) }[front]);
        const levels = new Set(usable.map((b) => b.level)).size;
        const text = `${turned}a site ${levels > 1 ? `stepped over ${levels} levels` : 'with water in it'}, planned from what is there and entered from the ${front}; every ground keeps the level it has`
          + `${head ? `; head ${head.toString()} across the line on the farthest level` : '; no ground lies across the line, so the first of the matched grounds takes what matters most and its twin the answer to it'}`
          + `${twins.length > 0 ? `; matched grounds, the same on both sides of the line: ${twins.map(([x, y]) => `${x.toString()} and ${y.toString()} (level ${String(at({ x: x.x1, y: x.y1 }).level)})`).join(', ')}` : ''}`
          + `${walk ? `; the walk up the line ${walk.toString()} climbs from level to level` : '; water lies on the line, so nothing is built on it: what is put on one bank is put the same on the other, and each bank is walked from the paths and bridges already there'}`
          + USE_NOTE;
        return plan([...(head ? [head] : []), ...twins.flat()], { head: top, middle: null, twins, walk, front, back, text });
      }
    }
    if (count === 1 || D < 18 || W < 9) {
      return plan([r], { head: r, middle: null, twins: [], walk: null, front, back, text: `one ground ${r.toString()}, entered from the ${front}${count > 1 ? '; too small to divide' : ''}` });
    }
    const gap = Math.max(0, Math.min(3, opts.gap ?? 1));
    const tw = W % 2 === 1 ? 3 : 2, t1 = (W - tw) / 2;
    let pairs = Math.floor((count - 1) / 2), mid = (count - 1) % 2 === 1;
    const side = t1 - gap;
    if (side < 6) { mid = mid || pairs > 0; pairs = 0; }
    // A ground on the line stands between the first pair where the place is wide, else in a band of its own next to the head.
    const midWide = (() => { const m = Math.round(W * (0.34 + next() * 0.12)); return m % 2 === W % 2 ? m : m + 1; })();
    const beside = Math.floor((W - midWide) / 2) - 2;
    let abreast = mid && pairs > 0 && midWide >= 9 && beside >= 7;
    // A ground on the line ends a stair's run short of the head, so the head's stair comes down before it and not into it.
    let band = 7, run: number = STAIR_RUN;
    const need = (): number => {
      const bands = pairs + (mid && !abreast ? 1 : 0);
      return bands * band + Math.max(0, bands - 1) * 2 + 2 + (mid ? run : 0);
    };
    // The head is deep enough for its main thing with a cell before and behind it, whatever else must give way.
    const chiefDeep = chief ? ((): number => { const f = footprint(chief.id, 0, 0, turns ? DOOR_ROTATION[front] : 0); return upright ? f.h : f.w; })() : 5;
    const least = Math.min(D - 2, chiefDeep + 3);
    let hd = Math.max(13, least, Math.round(D * (0.36 + next() * 0.1)));
    while (D - hd < need() && hd > least) hd--;
    // On a short site the head's stair comes down into the ground on the line, which then takes a floor and not water.
    if (D - hd < need()) run = 0;
    if (D - hd < need()) band = 6;
    if (D - hd < need() && mid && !abreast && pairs > 0 && midWide >= 9 && beside >= 7) abreast = true;
    while (D - hd < need() && pairs > 1) pairs--;
    while (D - hd < need() && (pairs > 0 || mid)) { if (pairs > 0) pairs--; else mid = false; }
    const head = Object.assign(box(0, D - hd, W - 1, D - 1), { stairOut: true });
    const walk = box(t1, 0, t1 + tw - 1, D - hd - 1);
    // The walk runs on to the edge of the selection where the ground was drawn in from it.
    const edge = selected ? region : walk;
    const reach = { south: new Rect(walk.x1, walk.y1, walk.x2, edge.y2), north: new Rect(walk.x1, edge.y1, walk.x2, walk.y2),
      west: new Rect(edge.x1, walk.y1, walk.x2, walk.y2), east: new Rect(walk.x1, walk.y1, edge.x2, walk.y2) }[front];
    const stacked = mid && !abreast, middle0 = mid;
    const bands = pairs + (stacked ? 1 : 0);
    const twins: [Rect, Rect][] = [];
    let middle: Rect | null = null;
    if (bands > 0) {
      const top = D - hd - 3, landing = middle0 ? run : 0;
      const room = top + 1 - (bands - 1) * 2 - landing;
      const weights = Array.from({ length: bands }, () => 1 + next() * 0.6);
      const total = weights.reduce((x, y) => x + y, 0);
      let depths = weights.map((w) => Math.floor(room * w / total));
      depths[bands - 1] = room - depths.slice(0, -1).reduce((x, y) => x + y, 0);
      const even = Math.floor(room / bands);
      if (Math.min(...depths) < band) depths = depths.map((_, k) => (k === bands - 1 ? room - even * (bands - 1) : even));
      // Bands from the head toward the front; what the rounding left goes to the band at the front.
      let d2 = top;
      for (let k = 0; k < bands; k++) {
        const lowest = Math.max(0, d2 - depths[k]! - (k === 0 ? landing : 0) + 1);
        if (stacked && k === 0) {
          // No more than twice as wide as it is deep, so a floor or water on it keeps a figure.
          const deep = d2 - landing - lowest + 1;
          const m = Math.max(Math.round(W * (0.06 + next() * 0.12)), Math.ceil((W - 2 * deep) / 2));
          middle = box(m, lowest, W - 1 - m, d2 - landing);
        } else if (abreast && twins.length === 0) {
          middle = box((W - midWide) / 2, lowest, (W - midWide) / 2 + midWide - 1, d2 - landing);
          // The pair beside it is as deep as it is, so all three stand on one cross line.
          twins.push([box(0, lowest, beside - 1, d2 - landing), box(W - beside, lowest, W - 1, d2 - landing)]);
        } else twins.push([box(0, lowest, side - 1, d2), box(W - side, lowest, W - 1, d2)]);
        d2 = lowest - 3;
      }
    }
    const list = [head, ...(middle ? [middle] : []), ...twins.flat()];
    const text = `${fixed && came !== front ? `${opts.main} cannot be turned and shows its front to the ${front}, so the place is composed from the ${front} and the path that arrives from the ${came} is joined to it; ` : `entered from the ${front}; `}head ${head.toString()} across the far end`
      + `${middle ? `, a ground on the line ${middle.toString()}` : ''}`
      + `${twins.length > 0 ? `, matched grounds ${twins.map(([x, y]) => `${x.toString()} and ${y.toString()}`).join(', ')}` : ''}`
      + `, the walk up the line ${reach.toString()}${list.length < count ? `; room for ${list.length} grounds only` : ''}`
      + `${middle && run === 0 ? '; the head\'s stair comes down into the ground on the line, so that ground takes a floor, not water' : ''}`
      + USE_NOTE;
    return plan(list, { head, middle, twins, walk: framed(reach), front, back, text });
  }
  const USE_NOTE = '; once what stands on the grounds is placed, paths(..., {trunk}) lays the walk and gives each ground a group people use';

  return { parts };
}
