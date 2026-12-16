/**
 * The water of a place, each piece built whole: a pond with its bank, a lake with its court, walk and bridge, a
 * cascade over a terrace, a mere with a free outline, and the form water over a large rectangle is given.
 */
import { Rect, type Cell } from '../kit';
import { Outcome, amended } from '../outcome';
import { OPPOSITE, SIDES, keyOf, pt, type Side } from '../sides';
import type { Gate, KitBase, Pieces } from './pieces';
import type { Grounds } from './grounds';

interface PondOptions { level?: number; round?: boolean; bank?: boolean; fall?: unknown; cross?: boolean }

interface LakeOptions { head?: unknown; islands?: boolean; cross?: boolean }

interface CascadeOptions { fall?: unknown }

/** The water pieces of one run. */
export function createWater(base: KitBase, pieces: Pieces, grounds: Grounds) {
  const { boundsFor, span, framed, region } = base.ctx;
  const { palette, fits } = base.items;
  const { bare, arrival, at, firm, open, uprightPlace, entries, acrossLine } = base.reading;
  const { pool, pave, fall, terrain, plant, route, remove } = base.writes;
  const { piece, sidesOf, rand, stairAcross, edgeLine, clump, gateList, streamOf } = pieces;
  const { terrace } = grounds;

  async function pond(target: unknown, opts: PondOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'pond');
    // A crossing: two pools end to end with a walk between them from bank to bank.
    const long = r.w >= r.h;
    if (opts.cross && opts.fall === undefined && (long ? r.w : r.h) >= 16 && (long ? r.h : r.w) >= 7) {
      const inner = r.inset(2);
      const half = Math.floor(((long ? inner.w : inner.h) - 4) / 2);
      const [first, gap, second] = long ? inner.cols(half, '*', half) : inner.rows(half, '*', half);
      const pools = [await pool(first!, { ...(opts.level !== undefined ? { level: opts.level } : {}), round: opts.round ?? true })];
      if (pools[0]!.ok) pools.push(await pool(second!, { ...(opts.level !== undefined ? { level: opts.level } : {}), round: opts.round ?? true }));
      if (pools.every((p) => p.ok)) {
        const walk = long ? new Rect(gap!.x1 + 1, r.y1, gap!.x2 - 1, r.y2) : new Rect(r.x1, gap!.y1 + 1, r.x2, gap!.y2 - 1);
        const paved = [await pave(walk.cells().filter(bare), palette.main), await pave(r.ring(1).filter(bare), palette.curb)];
        const says = `two pools ${first!.toString()} and ${second!.toString()} with a walk across between them ${walk.toString()}; paved bank round it`;
        return piece('pond', r, [...pools, ...paved], says,
          { water: first, level: pools[0]!.level, walk, pools: [first, second] });
      }
    }
    // The water keeps a rim of half cells round it, which the paved bank lies outside.
    const banked = opts.bank !== false && r.w >= 7 && r.h >= 7;
    const made = await pool(banked ? r.inset(2) : r, { ...(opts.level !== undefined ? { level: opts.level } : {}), round: opts.round ?? true });
    if (!made.ok) return made;
    const parts: Outcome[] = [made];
    // The fall is cut before the bank is paved, since paving in its course would stop it.
    const falls = opts.fall === undefined ? [] : sidesOf(opts.fall, []);
    for (const side of falls) parts.push(await fall(made, side));
    if (banked) parts.push(await pave(r.ring(1).filter(bare), palette.curb));
    return piece('pond', r, parts, `${parts.filter((p) => p !== made && p.line.startsWith('fall')).map((p) => p.line).concat(made.line).reverse().join('; ')}${banked ? '; paved bank round it' : ''}`, { water: made.water, level: made.level });
  }
  /** Water with a bank that curves, a court at its head, islands, a bridge at its waist, a walk round it and a seat bay each side. */
  async function lake(target: unknown, opts: LakeOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'lake');
    const foot = sidesOf(opts.head, []).map((side) => OPPOSITE[side])[0] ?? arrival(r);
    const head = OPPOSITE[foot];
    const upright = head === 'north' || head === 'south';
    const L = upright ? r.h : r.w, W = upright ? r.w : r.h;
    if (W < 14 || L < 18) {
      const small = await pond(r, {});
      return amended(small, { text: `${small.line}; a lake wants 14 across and 18 along, so this is a pond` });
    }
    // A cell by its distance from the head (u) and across (v).
    const cell = (u: number, v: number): Cell => (head === 'north' ? { x: r.x1 + v, y: r.y1 + u } : head === 'south' ? { x: r.x1 + v, y: r.y2 - u }
      : head === 'west' ? { x: r.x1 + u, y: r.y1 + v } : { x: r.x2 - u, y: r.y1 + v });
    const box = (u1: number, v1: number, u2: number, v2: number): Rect => span(cell(u1, v1), cell(u2, v2));
    const level = at(r.cx, r.cy).level;
    const uneven = r.inset(1).cells().filter((c) => !firm(c, level)).length;
    if (typeof level !== 'number' || uneven > r.area / 10) {
      return new Outcome({ ok: false, text: `lake ${r.toString()}: nothing done. A lake lies on level, dry ground and ${uneven} cells here are not; flatten(r) first, or give it a level part` });
    }
    const headDepth = Math.max(4, Math.min(6, Math.round(L * 0.18)));
    const u0 = headDepth + 2, u1 = L - 5, long = u1 - u0 + 1;
    const widest = Math.floor(W / 2) - 5;
    const cross = opts.cross !== false && long >= 14;
    // Two bellies either side of a narrow waist; where the waist lies and which belly is the wider differ from job to job.
    const waistAt = 0.38 + rand() * 0.24, nearFull = 0.4 + rand() * 0.25, farFull = 0.4 + rand() * 0.25;
    const mid = (W - 1) / 2, waist = u0 + Math.floor(long * waistAt);
    // A belly comes to a point at its middle and draws in at its shoulders, so it reads as a drawn figure and not as an oval.
    const swell = (a: number): number => (Math.sin(Math.PI * a) - 0.2 * Math.sin(3 * Math.PI * a)) / 1.2;
    const half = (u: number): number => {
      const t = (u - u0) / (long - 1);
      if (!cross) return widest * (0.45 + 0.55 * swell(t));
      if (u >= waist - 2 && u <= waist + 1) return 2;
      const wt = (waist - u0) / (long - 1);
      const along = t < wt ? t / wt : (t - wt) / (1 - wt);
      return Math.max(2, widest * (0.4 + (t < wt ? nearFull : farFull) * swell(along)));
    };
    const wet: Cell[] = [];
    for (let u = u0; u <= u1; u++) for (let v = 0; v < W; v++) if (Math.abs(v - mid) <= half(u) - 0.25) wet.push(cell(u, v));
    const made = await terrain('lake', 'water', wet, level, true);
    if (!made.ok) return made;
    const parts: Outcome[] = [made];
    const says: string[] = [];

    // Islands on the long axis: ground returned inside the water, far enough from the bank to stay islands.
    const islands: Rect[] = [];
    if (opts.islands !== false) {
      const even = W % 2 === 0;
      // One island in the middle of each belly, as large as its water leaves room for.
      const middles = cross ? [Math.round((waist + 2 + u1) / 2), Math.round((u0 + waist - 3) / 2)] : [u0 + Math.round(long * 0.5)];
      // Water on every side: a bank row and open water beside the island, and a row of water before and after it.
      const roomFor = (from: number, size: number): boolean => {
        for (let k = from - 1; k <= from + size; k++) {
          if (k < u0 || k > u1 || half(k) - 0.25 < size / 2 + (k < from || k >= from + size ? 1.5 : 2.5)) return false;
        }
        return true;
      };
      for (const u of middles) {
        const size = (even ? [4, 2] : [3, 1]).find((n) => roomFor(u - Math.floor(n / 2), n));
        if (size === undefined) continue;
        const from = u - Math.floor(size / 2), across = (W - size) / 2;
        const island = box(from, across, from + size - 1, across + size - 1);
        const back = await terrain('island', 'erase', island, 0);
        if (back.ok) { islands.push(island); parts.push(back); }
      }
      // Each island is planted as its own mirror image: its middle in one flower, its corners in another.
      for (const island of islands) {
        const corners = island.w < 3 ? []
          : [{ x: island.x1, y: island.y1 }, { x: island.x2, y: island.y1 }, { x: island.x1, y: island.y2 }, { x: island.x2, y: island.y2 }];
        const middle = island.w >= 3 ? island.inset(1).cells() : island.cells();
        if (palette.flowers[0]) parts.push(await plant(middle, palette.flowers[0]));
        if (corners.length > 0 && palette.flowers[1]) parts.push(await plant(corners, palette.flowers[1]));
      }
      if (islands.length > 0) says.push(`${islands.length} planted island${islands.length > 1 ? 's' : ''}`);
    }

    // The crossing: a bridge over the waist, laid before any walk so the route has only the water to answer.
    let bridged = false;
    if (cross) {
      const bank = (dir: 1 | -1): number => {
        let v = Math.round(mid + dir * 0.5);
        while (v > 0 && v < W - 1 && !firm(cell(waist, v), level)) v += dir;
        return v + dir;
      };
      const a = cell(waist, bank(-1)), b = cell(waist, bank(1));
      const way = await route(a, b, palette.curb, { width: 2 });
      bridged = way.ok && /bridge/.test(way.line);
      if (way.ok && !bridged) {
        const cover = /covers x (\d+)\.\.(\d+), y (\d+)\.\.(\d+)/.exec(way.line);
        if (cover) await remove(new Rect(Number(cover[1]), Number(cover[3]), Number(cover[2]), Number(cover[4])), { kind: 'road' });
      }
      if (bridged) { parts.push(way); says.push(`a bridge across its waist between ${pt(a)} and ${pt(b)}`); }
      else says.push('no bridge fitted its waist');
    }

    // The court at the head, where its focus stands.
    const court = box(0, 1, headDepth - 1, W - 2);
    const band = W % 2 === 0 ? 2 : 3, bandFrom = (W - band) / 2;
    const centre = framed(court.center(court.w % 2 === 0 ? 2 : 1, court.h % 2 === 0 ? 2 : 1));
    parts.push(await pave(court.cells().filter((c) => open(c, level)), palette.main));
    parts.push(await pave(court.ring(1).filter((c) => firm(c, level)), palette.curb));
    const headGate = box(0, bandFrom, 0, bandFrom + band - 1);
    const marks = centre.grow(1).cells().filter((c) => firm(c, level));
    if (marks.length > 0) parts.push(await pave(marks, palette.accent));
    const headMarks = headGate.cells().filter((c) => firm(c, level));
    if (headMarks.length > 0) parts.push(await pave(headMarks, palette.trim));

    // The walk: the two cells of firm ground nearest the bank all the way round, so it follows the curve.
    const body = box(u0 - 3, 0, L - 1, W - 1);
    const soft = new Set(body.cells().filter((c) => { const a = at(c); return a.water !== null || a.edge !== null; }).map(keyOf));
    const near = (c: Cell, set: Set<string>): boolean => new Rect(c.x - 1, c.y - 1, c.x + 1, c.y + 1).cells().some((n) => set.has(keyOf(n)));
    const land = body.cells().filter((c) => !soft.has(keyOf(c)) && firm(c, level));
    const first = land.filter((c) => near(c, soft));
    const firstKeys = new Set(first.map(keyOf));
    const second = land.filter((c) => !firstKeys.has(keyOf(c)) && near(c, firstKeys));
    const islandKeys = new Set(islands.flatMap((i) => i.cells()).map(keyOf));
    const walk = [...first, ...second].filter((c) => !islandKeys.has(keyOf(c)) && bare(c));
    parts.push(await pave(walk, palette.curb));
    // The way in: from the walk's foot to the foot of the piece, on the axis.
    const gate = box(L - 1, bandFrom, L - 1, bandFrom + band - 1);
    parts.push(await pave(box(u1 + 1, bandFrom, L - 1, bandFrom + band - 1).cells().filter((c) => open(c, level)), palette.main));
    parts.push(await pave(gate.cells().filter((c) => firm(c, level)), palette.trim));
    // Each end joined to the edge of the selection, with a stair where a step in the ground lies across it.
    for (const [g, side] of [[headGate, head], [gate, foot]] as const) {
      const d = SIDES[side];
      const out: Cell[] = [];
      for (let k = 1; k <= 2; k++) out.push(...g.shift(d.x * k, d.y * k).cells().filter((c) => region.contains(c.x, c.y)));
      const stair = await stairAcross([...g.cells(), ...out]);
      if (stair) { parts.push(stair); says.push(`a stair at its ${side} end`); }
      const flat = out.filter((c) => open(c, level));
      if (flat.length > 0) parts.push(await pave(flat, palette.main));
    }

    // A bay each side of the waist, where the bank draws in and leaves the widest ground.
    const at0 = cross ? waist : u0 + Math.round(long * 0.12);
    const bays = [box(at0 - 2, 1, at0 + 1, 2), box(at0 - 2, W - 3, at0 + 1, W - 2)];
    // A second pair beside the far belly on a long lake, so both ends have somewhere to sit.
    const farBay = cross ? Math.round((waist + 2 + u1) / 2) : -1;
    if (cross && u1 - waist >= 9) bays.push(box(farBay - 2, 1, farBay + 1, 2), box(farBay - 2, W - 3, farBay + 1, W - 2));
    parts.push(await pave(bays.flatMap((b) => b.cells()).filter((c) => open(c, level)), palette.trim));
    says.push(`${bays.length} seat bays, half on each side, at ${bays.map((b) => b.toString()).join(', ')}`);
    // A fence line down both long sides, which the groups stand in front of.
    parts.push(...await edgeLine([...box(headDepth, 0, L - 1, 0).cells(), ...box(headDepth, W - 1, L - 1, W - 1).cells()], level, { id: palette.rail }));

    // Planting in groups along the outer ground of both bellies, each with its mirror image.
    let n = 0;
    for (let u = u0 + 1; u <= u1; u += 5) {
      if ((u >= at0 - 4 && u <= at0 + 3) || (bays.length > 2 && u >= farBay - 3 && u <= farBay + 2)) continue;
      for (const v of [1, W - 2]) {
        const inward = v === 1 ? 1 : -1;
        parts.push(...await clump(cell(u, v), [cell(u + 1, v), cell(u, v + inward)], level, n));
      }
      n++;
    }
    return piece('lake', r, parts,
      `a court at the ${head} head ${court.toString()}, water with a curving bank over ${made.done} cells${says.length > 0 ? `, ${says.join(', ')}` : ''}, a walk round it and a fence line down both sides, the way in from the ${foot}`,
      { water: made.top, level, head: court, floor: court, centre, island: islands[0] ?? null, islands, bays,
        gates: gateList([{ side: foot, rect: gate, wide: band }, { side: head, rect: headGate, wide: band }]) },
    );
  }
  /** Raised water falling into a pond below: the terrace with a stair each side, the pool on it, the fall, the pond, a walk from each stair round the pond and the way in. */
  async function cascade(target: unknown, opts: CascadeOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'cascade');
    const front = sidesOf(opts.fall, [arrival(r)])[0]!;
    const upright = front === 'north' || front === 'south';
    const L = upright ? r.h : r.w, W = upright ? r.w : r.h;
    const level = at(r.cx, r.cy).level;
    if (L < 18 || W < 20 || typeof level !== 'number') {
      return new Outcome({ ok: false, text: `cascade ${r.toString()}: nothing done. It wants 20 across and 18 toward the fall on level ground; on less, stand a pond with a fall on a terrace above another pond` });
    }
    // A cell by its distance from the back (u) and across (v); the water falls toward the front.
    const cell = (u: number, v: number): Cell => (front === 'south' ? { x: r.x1 + v, y: r.y1 + u } : front === 'north' ? { x: r.x1 + v, y: r.y2 - u }
      : front === 'east' ? { x: r.x1 + u, y: r.y1 + v } : { x: r.x2 - u, y: r.y1 + v });
    const local = (c: Cell): { u: number; v: number } => (front === 'south' ? { u: c.y - r.y1, v: c.x - r.x1 } : front === 'north' ? { u: r.y2 - c.y, v: c.x - r.x1 }
      : front === 'east' ? { u: c.x - r.x1, v: c.y - r.y1 } : { u: r.x2 - c.x, v: c.y - r.y1 });
    const box = (u1: number, v1: number, u2: number, v2: number): Rect => span(cell(u1, v1), cell(u2, v2));
    const back = Math.round(L * 0.45);
    const basin = box(back + 2, 4, L - 4, W - 5);
    const low = await pool(basin.inset(2), { round: true });
    if (!low.ok) return low;
    const sides: Side[] = upright ? ['west', 'east'] : ['north', 'south'];
    const raised = await terrace(box(1, 0, back - 1, W - 1), level + 1, { stair: sides });
    const top = raised.top instanceof Rect ? raised.top : null;
    if (!raised.ok || !top) return piece('cascade', r, [low, raised], `the pond below ${basin.toString()}, but no terrace: ${raised.line}`, { lower: low.water });
    const upper = await pond(top.inset(1), { fall: front });
    const parts: Outcome[] = [low, raised, upper];
    // The pond's bank, paved after the fall is cut so nothing lies in its course.
    parts.push(await pave(basin.ring(1).filter((c) => open(c, level)), palette.curb));
    // A walk from the foot of each stair to the bank, so the top, the pond and the way in are one walk.
    const feet = (raised.gates as Gate[]).map((g) => local({ x: g.rect.cx, y: g.rect.cy }));
    for (const f of feet) {
      // One cell in from the edge, which a fence line may take.
      const u = Math.round(f.u), v = Math.max(1, Math.min(W - 2, Math.round(f.v)));
      const strips = [box(u, v, back + 2, v), v > W / 2 ? box(back + 2, W - 5, back + 2, v) : box(back + 2, v, back + 2, 4)];
      parts.push(await pave(strips.flatMap((strip) => strip.cells()).filter((c) => open(c, level)), palette.main));
    }
    const band = W % 2 === 0 ? 2 : 3, bandFrom = (W - band) / 2;
    const gate = box(L - 1, bandFrom, L - 1, bandFrom + band - 1);
    parts.push(await pave(box(L - 4, bandFrom, L - 2, bandFrom + band - 1).cells().filter((c) => open(c, level)), palette.main));
    parts.push(await pave(gate.cells().filter((c) => open(c, level)), palette.trim));
    // A fence line down both sides of the low ground, and planting in groups in front of it.
    parts.push(...await edgeLine([...box(back + 3, 0, L - 1, 0).cells(), ...box(back + 3, W - 1, L - 1, W - 1).cells()], level, { id: palette.rail }));
    let n = 0;
    for (let u = back + 4; u <= L - 5; u += 5) {
      for (const v of [1, W - 2]) parts.push(...await clump(cell(u, v), [cell(u + 1, v), cell(u, v + (v === 1 ? 1 : -1))], level, n));
      n++;
    }
    const stairs = feet.length;
    return piece('cascade', r, parts,
      `a terrace ${top.toString()} at level ${level + 1} with ${stairs} stair${stairs === 1 ? '' : 's'}, a pool on it whose water falls to the ${front} into a pond ${basin.toString()} below, `
        + `a walk from the stairs round the pond and the way in from the ${front}; its walks end at the falling water as meant, so the path ends listed there stay${upper.ok ? '' : `; the pool on the terrace did not land (${upper.line})`}`,
      { top, level: level + 1, upper: upper.water, lower: low.water, basin, gates: gateList([{ side: front, rect: gate, wide: band }]) });
  }

  /** Water with a free outline, alike either side of its own middle line: a body with bays run into it, an island where it is wide, low planting along its bank. */
  async function mere(target: unknown, opts: { rim?: boolean; island?: boolean } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'mere');
    const level = at(r.cx, r.cy).level;
    const inner = r.inset(1);
    if (typeof level !== 'number' || inner.w < 6 || inner.h < 6) return pond(r, {});
    const rounds: { x: number; y: number; rx: number; ry: number }[] = [];
    // Laid out across (a) and along (l) the line of the place, about the exact middle across, so both banks are one outline mirrored;
    // one size of ground always gets one outline within a job, so two waters of a matched pair are twins.
    const upright = uprightPlace();
    const Wm = upright ? inner.w : inner.h, Lm = upright ? inner.h : inner.w;
    const next = streamOf(`mere ${Wm}x${Lm}`);
    const round = (a: number, l: number, ra: number, rl: number): void => {
      rounds.push(upright ? { x: inner.x1 - 0.5 + a, y: inner.y1 - 0.5 + l, rx: ra, ry: rl }
        : { x: inner.x1 - 0.5 + l, y: inner.y1 - 0.5 + a, rx: rl, ry: ra });
    };
    const bodyA = Wm * (0.38 + next() * 0.08), bodyL = Lm * (0.34 + next() * 0.1), bodyAt = Lm * (0.44 + next() * 0.12);
    round(Wm / 2, bodyAt, bodyA, bodyL);
    const bays = Lm > Wm * 1.4 ? 2 : 1;
    for (let k = 0; k < bays; k++) {
      // A bay each side of the line, toward one end of the body, and a small round on the line at the other end.
      const size = Math.min(Wm, Lm) * (0.15 + next() * 0.08), off = Math.min(Wm / 2 - size, bodyA * (0.7 + next() * 0.3));
      const l = k === 0 ? bodyAt - bodyL * (0.35 + next() * 0.4) : bodyAt + bodyL * (0.35 + next() * 0.4);
      const lc = Math.max(size, Math.min(Lm - size, l));
      const longer = size * (1 + next() * 0.4);
      round(Wm / 2 - off, lc, size, longer);
      round(Wm / 2 + off, lc, size, longer);
    }
    const tip = Math.min(Wm, Lm) * (0.14 + next() * 0.08);
    round(Wm / 2, Math.max(tip, Math.min(Lm - tip, bodyAt + bodyL * 0.95)), tip * 1.2, tip);
    const within = (c: Cell): boolean => rounds.some((o) => ((c.x - o.x) / o.rx) ** 2 + ((c.y - o.y) / o.ry) ** 2 <= 1);
    // Water keeps four cells off where a path arrives, so the way in has ground to land on.
    const arrivals = entries().map((e) => e.rect.grow(4));
    // And three cells off water that lies there already, so the two never read as one water broken in the middle.
    const other = r.grow(3).cells().filter((c) => { const a = at(c); return a.water !== null || a.edge === 'bank'; });
    const stepped = r.grow(2).cells().filter((c) => at(c).edge === 'step');
    const apart = (c: Cell): boolean => other.every((k) => Math.max(Math.abs(k.x - c.x), Math.abs(k.y - c.y)) > 3)
      && stepped.every((k) => Math.max(Math.abs(k.x - c.x), Math.abs(k.y - c.y)) > 2);
    const may = (c: Cell): boolean => within(c) && open(c, level) && !arrivals.some((e) => e.contains(c.x, c.y)) && apart(c);
    // A cell is water only where its image across the line is too, so the outline stays one form mirrored.
    const wet = inner.cells().filter((c) => may(c) && may(acrossLine(c, inner)));
    if (wet.length < 12) return new Outcome({ ok: false, text: `mere ${r.toString()}: nothing done. No room here for water clear of the way in and of the water beside it; give it other ground` });
    const edged = new Set(r.cells().filter((c) => at(c).edge !== null).map(keyOf));
    const made = await terrain('mere', 'water', wet, level, true);
    if (!made.ok) return made;
    const parts0: Outcome[] = [made];
    const says: string[] = [];
    // An island on the line in the body of the water, as wide as the water's parity lets it sit on the exact middle, larger where the body is.
    const body = rounds[0]!;
    const least = Math.min(body.rx, body.ry);
    if (opts.island !== false && least >= 4.5) {
      const grown = least >= 7 ? 2 : 0;
      const wide = (Wm % 2 === 1 ? 3 : 2) + grown, deep = 2 + grown;
      const a1 = Math.round((Wm - wide) / 2), l1 = Math.round(bodyAt - deep / 2);
      const island = upright ? new Rect(inner.x1 + a1, inner.y1 + l1, inner.x1 + a1 + wide - 1, inner.y1 + l1 + deep - 1)
        : new Rect(inner.x1 + l1, inner.y1 + a1, inner.x1 + l1 + deep - 1, inner.y1 + a1 + wide - 1);
      const back = await terrain('island', 'erase', island, 0);
      if (back.ok) {
        parts0.push(back);
        // A tree on its middle where the island is odd across, low planting on the rest.
        const mid = wide % 2 === 1 && palette.trees[0] ? island.center(1, 1) : null;
        const stood = mid && fits(palette.trees[0]!, mid).length > 0 ? await plant(mid.cells(), palette.trees[0]!) : null;
        if (stood?.ok) parts0.push(stood);
        const low = island.cells().filter((c) => bare(c) && at(c).edge === null && !(stood?.ok && mid!.contains(c.x, c.y)));
        if (palette.flowers[0] && low.length > 0) parts0.push(await plant(low, palette.flowers[0]));
        says.push(stood?.ok ? 'a planted island with a tree' : 'a planted island');
      }
    }
    // Low planting along the bank, two cells off the water, by one rule on both sides of the line.
    const soft = new Set(r.cells().filter((c) => { const a = at(c); return a.water !== null || (a.edge !== null && !edged.has(keyOf(c))); }).map(keyOf));
    const nearSoft = (c: Cell, d: number): boolean => new Rect(c.x - d, c.y - d, c.x + d, c.y + d).cells().some((k) => soft.has(keyOf(k)));
    // Where a path may come to the water: on each side, the bank cell nearest the middle of that side, kept clear of planting.
    const bank = r.cells().filter((c) => !soft.has(keyOf(c)) && open(c, level) && nearSoft(c, 1));
    const shore = (['north', 'south', 'west', 'east'] as const).flatMap((side) => {
      const d = SIDES[side];
      const best = [...bank].sort((a, b) => (b.x * d.x + b.y * d.y) - (a.x * d.x + a.y * d.y)
        || (Math.abs(a.x - r.cx) + Math.abs(a.y - r.cy)) - (Math.abs(b.x - r.cx) + Math.abs(b.y - r.cy)))[0];
      return best ? [best] : [];
    });
    const clearOf = (c: Cell): boolean => shore.every((k) => Math.abs(k.x - c.x) > 2 || Math.abs(k.y - c.y) > 2);
    const ringAt = (c: Cell): boolean => !soft.has(keyOf(c)) && open(c, level) && nearSoft(c, 2) && !nearSoft(c, 1) && clearOf(c)
      && region.inset(3).contains(c.x, c.y);
    const rim = r.cells().filter((c) => ringAt(c) && ringAt(acrossLine(c, r)));
    const cx = wet.reduce((t, c) => t + c.x, 0) / Math.max(1, wet.length), cy = wet.reduce((t, c) => t + c.y, 0) / Math.max(1, wet.length);
    if (opts.rim !== false && palette.flowers.length > 0) {
      const flower = palette.flowers[Math.floor(next() * palette.flowers.length)]!;
      // Every third cell counted outward from the line and along it, so the two banks carry the same planting.
      const off = (c: Cell): number => (upright ? Math.floor(Math.abs(2 * c.x - r.x1 - r.x2) / 2) + c.y - r.y1
        : Math.floor(Math.abs(2 * c.y - r.y1 - r.y2) / 2) + c.x - r.x1);
      const set = rim.filter((c) => off(c) % 3 === 0);
      if (set.length > 0) { parts0.push(await plant(set, flower)); says.push(`${flower} along its bank`); }
    }
    return piece('mere', r, parts0, `water with a free outline, alike on both sides of its middle line, over ${made.done} cells${says.length > 0 ? `, ${says.join(', ')}` : ''}`,
      { water: made.top, level, rim, shore, centre: framed(new Rect(Math.round(cx), Math.round(cy), Math.round(cx), Math.round(cy))) });
  }
  /** Water asked for over a large rectangle of level ground is drawn with a form; `plain` keeps the rectangle. */
  async function formedWater(
    target: unknown, opts: { level?: number; round?: boolean; plain?: boolean }, plainly: (o: { level?: number; round?: boolean }) => Promise<Outcome>,
  ): Promise<Outcome> {
    const r = target instanceof Rect ? target : null;
    const here = r ? at(r.cx, r.cy) : null;
    if (r && here && opts.plain !== true && r.w >= 8 && r.h >= 8 && here.water === null && here.level === (opts.level ?? here.level) && typeof here.level === 'number') {
      const made = await mere(r);
      if (made.ok) return amended(made, { text: `${made.line}; water over a rectangle this large is drawn with a form, and {plain: true} keeps the rectangle where the order asks for one` });
    }
    return plainly(opts);
  }

  return { pond, lake, cascade, mere, formedWater };
}
