/**
 * The walks of a place, laid after its parts: the walk up the line with the stair or the way round water it needs,
 * a branch to each target and every arriving path joined to it, each walk searched over level, open ground.
 */
import { isRamp } from '../../../../core/model/traits';
import { getCatalogItem } from '../../../../state/catalog';
import { getPlacedObjectSize } from '../../../../state/object-geometry';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome } from '../outcome';
import { SIDES, STEPS4, keyOf, least, pt } from '../sides';
import type { Gate, KitBase, Pieces } from './pieces';
import type { Furnishing } from './furnishing';

/** The walk layer of one run. */
export function createWalks(base: KitBase, pieces: Pieces, furnishing: Furnishing) {
  const { boundsFor, pointOf, region, span, state } = base.ctx;
  const { palette } = base.items;
  const { at, entries, arrival, bare, frontOf } = base.reading;
  const { remove, pave, route, put } = base.writes;
  const { aim, gateOf, stairAcross, piece } = pieces;
  const { furnish } = furnishing;

  /** The cells before a house's door on its centre line, which a walk to it covers so that it meets the door squarely. */
  const doorway = (target: unknown): Cell[] => {
    const t = target as { way?: unknown; house?: { way?: unknown } };
    const way = target instanceof Outcome ? (t.house?.way instanceof Rect ? t.house.way : t.way instanceof Rect ? t.way : null) : null;
    return way ? way.cells() : [];
  };
  /** The cells a path may be led to for `target`: a house's doorstep, a piece's openings, a cell, or the middle of each side of a rectangle. */
  const reachOf = (target: unknown): Cell[] => {
    const doored = target as { front?: Cell; house?: { front?: Cell }; gates?: unknown };
    if (target instanceof Outcome && doored.house?.front) return [doored.house.front];
    if (target instanceof Outcome && doored.front && typeof doored.front.x === 'number') return [doored.front];
    if (target instanceof Outcome && Array.isArray(doored.gates) && doored.gates.length > 0) {
      return (doored.gates as Gate[]).map((g) => { const d = SIDES[g.side], a = aim(g); return { x: a.x + d.x, y: a.y + d.y }; });
    }
    const shore = (target as { shore?: Cell[] }).shore;
    if (target instanceof Outcome && Array.isArray(shore) && shore.length > 0) return shore;
    if (target instanceof Rect && doored.front) return [doored.front];
    if (target instanceof Rect || target instanceof Outcome) {
      const r = boundsFor(target, 'paths');
      const mids = [{ x: r.cx, y: r.y1 - 1 }, { x: r.cx, y: r.y2 + 1 }, { x: r.x1 - 1, y: r.cy }, { x: r.x2 + 1, y: r.cy }];
      return mids.map((c) => ({ x: Math.round(c.x), y: Math.round(c.y) }));
    }
    return [pointOf(target, 'paths target')];
  };
  /**
   * The cells of a walk `width` wide over level, open ground from any of `sources` to `goal`: the cheapest in steps,
   * where a turn costs more than a step and paving already laid costs least, so walks run straight and share their way.
   */
  const trail = (sources: readonly Cell[], goal: Cell, width: number, must: readonly Cell[] = []): Cell[] | null => {
    const level = at(goal).level;
    const known = new Map<string, number>();
    const kind = (c: Cell): number => {
      const k = keyOf(c);
      let v = known.get(k);
      if (v === undefined) {
        const a = at(c);
        // Low planting gives way to a walk at a price; anything else that stands is walked round.
        const soft = typeof a.object === 'string' && palette.flowers.includes(a.object);
        v = !region.contains(c.x, c.y) || a.level !== level || a.edge !== null || a.water !== null || (a.object !== null && !soft) ? 0
          : soft ? 3 : a.paving !== null ? 2 : 1;
        known.set(k, v);
      }
      return v;
    };
    const block = (c: Cell): Cell[] => (width > 1 ? [c, { x: c.x + 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x + 1, y: c.y + 1 }] : [c]);
    const stands = (c: Cell): boolean => block(c).every((k) => kind(k) > 0);
    const anchors = (c: Cell): Cell[] => (width > 1 ? [c, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y - 1 }, { x: c.x - 1, y: c.y - 1 }] : [c]).filter(stands);
    // Where the walk must lie on given cells (the two before a door on a house's centre line), it ends covering them all.
    const covers = (a: Cell): boolean => must.every((m) => block(a).some((c) => c.x === m.x && c.y === m.y));
    const goals = new Set(anchors(goal).filter(covers).map(keyOf));
    if (goals.size === 0) return null;
    interface Step { c: Cell; d: number; k: string }
    const best = new Map<string, number>(), back = new Map<string, Step | null>();
    const buckets: Step[][] = [];
    const push = (c: Cell, d: number, cost: number, from: Step | null): void => {
      const k = `${c.x},${c.y},${d}`;
      if ((best.get(k) ?? Infinity) <= cost) return;
      best.set(k, cost); back.set(k, from);
      (buckets[cost] ??= []).push({ c, d, k });
    };
    for (const s of sources) for (const a of anchors(s)) push(a, -1, 0, null);
    for (let cost = 0; cost < buckets.length; cost++) {
      for (const cur of buckets[cost] ?? []) {
        if (best.get(cur.k) !== cost) continue;
        if (goals.has(keyOf(cur.c))) {
          const cells = new Map<string, Cell>();
          for (let at0: Step | null = cur; at0; at0 = back.get(at0.k) ?? null) for (const c of block(at0.c)) cells.set(keyOf(c), c);
          return [...cells.values()];
        }
        STEPS4.forEach((s, d) => {
          const n = { x: cur.c.x + s.x, y: cur.c.y + s.y };
          if (!stands(n)) return;
          const step = block(n).every((k) => kind(k) === 2) ? 1 : block(n).some((k) => kind(k) === 3) ? 14 : 4;
          push(n, d, cost + step + (cur.d !== -1 && cur.d !== d ? 6 : 0), cur);
        });
      }
    }
    return null;
  };
  /** A path network: from where a visitor arrives, each target joined to the nearest part of what is joined already, so the paths branch. */
  async function paths(targets: unknown, opts: { from?: unknown; id?: string; width?: number; trunk?: unknown; bare?: string } = {}): Promise<Outcome> {
    // A list of targets, or one target (a pair of numbers is one cell).
    const one = !Array.isArray(targets) || (targets.length > 0 && targets.every((t) => typeof t === 'number'));
    const list = ((one ? [targets] : targets) as unknown[])
      .flatMap((t) => (t instanceof Outcome && (t as { terrace?: unknown }).terrace instanceof Outcome ? [(t as { terrace?: unknown }).terrace, t] : [t]));
    const id = opts.id ?? palette.main;
    const inside = (c: Cell): boolean => region.contains(c.x, c.y);
    const paved = (): Set<string> => new Set(region.cells().filter((c) => at(c).paving !== null).map(keyOf));
    // A route pads its ends, so one starts and ends a few cells inside the selection.
    const width = opts.width ?? 2;
    const safe = region.inset(width + 1);
    const clamp = (c: Cell): Cell => ({ x: Math.max(safe.x1, Math.min(safe.x2, Math.round(c.x))), y: Math.max(safe.y1, Math.min(safe.y2, Math.round(c.y))) });
    // A route cannot end against a step or a bank, so an end is moved to the nearest cell with level ground all round it.
    const clearAt = (c: Cell): boolean => safe.contains(c.x, c.y)
      && new Rect(c.x - 1, c.y - 1, c.x + 1, c.y + 1).cells()
        .every((k) => { const a = at(k); return a.edge === null && a.water === null && a.level === at(c).level; });
    const pull = (c: Cell): Cell => {
      const p = clamp(c);
      for (let d = 0; d <= 6; d++) {
        const ring = new Rect(p.x - d, p.y - d, p.x + d, p.y + d).cells().filter((k) => Math.max(Math.abs(k.x - p.x), Math.abs(k.y - p.y)) === d && clearAt(k));
        if (ring.length > 0) return ring.sort((a, b) => (Math.abs(a.x - p.x) + Math.abs(a.y - p.y)) - (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)))[0]!;
      }
      return p;
    };
    const far = (a: Cell, b: Cell): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    // A part that was not built has nowhere to be reached, and is said so.
    const unbuilt = list.filter((t) => t instanceof Outcome && !t.ok).length;
    const waiting = list.filter((t) => !(t instanceof Outcome && !t.ok))
      .map((t) => ({ t, want: reachOf(t).filter(inside), at: reachOf(t).filter(inside).map(pull), must: doorway(t).filter(inside) }))
      .filter((w) => w.at.length > 0);
    // Where the walks begin: the cell asked, else on each path that arrives the cell nearest what is to be joined, the nearest of them first.
    const aims = waiting.flatMap((w) => w.at);
    const nearest = (c: Cell): number => Math.min(...aims.map((a) => far(a, c)), 1e9);
    const doors: Cell[] = opts.from !== undefined ? [pointOf(opts.from, 'paths from')]
      : entries().slice(0, 3).map((e) => least(e.rect.cells(), nearest)!).sort((a, b) => a.score - b.score).map((found) => found.item);
    if (doors.length === 0) doors.push(aim(gateOf(region, arrival(region))));
    const door = { x: Math.round(doors[0]!.x), y: Math.round(doors[0]!.y) };
    // A walk starts on the edge itself where the ground there is level with the ground inside, else a few cells in, with a lead laid after.
    const startOf = (d: Cell): Cell => {
      const inner = pull(d), a = at(d);
      return inside(d) && a.edge === null && a.water === null && a.object === null && a.level === at(inner).level ? d : inner;
    };
    const start = startOf(door);
    const nodes: Cell[] = [start];
    const parts: Outcome[] = [], joined: string[] = [], missed: string[] = [], laid: Cell[] = [];
    // A piece with openings is walked through, so its other openings carry the network on; bare ground is not.
    const through = (t: unknown): boolean => t instanceof Outcome && Array.isArray((t as { gates?: unknown }).gates);
    /** One walk from the network to `to`: found here over level ground, round whatever stands in the way; across a step or water the route tool lays it. */
    const walkTo = async (from: Cell, to: Cell, wanted: Cell, must: readonly Cell[] = []): Promise<string | null> => {
      const before = paved();
      // What stands on other ground than the walks so far (a house on a terrace) is walked to from the paving already on that ground, its stair's landing.
      const ground = at(wanted).level;
      const landing = nodes.some((n) => at(n).level === ground) ? []
        : region.cells().filter((c) => { const a = at(c); return a.paving !== null && a.level === ground; });
      const starts = landing.length > 0 ? landing : nodes;
      const walk = trail(starts, wanted, width, must) ?? trail(starts, wanted, width) ?? trail(starts, to, width)
        ?? (width > 1 ? trail(starts, wanted, 1) : null);
      const inWay = (walk ?? []).map((c) => at(c)).filter((a) => a.paving === null && typeof a.objectId === 'string').map((a) => a.objectId as string);
      if (inWay.length > 0) parts.push(await remove(inWay));
      const fill = [...(walk ?? []), ...(walk ? must : [])].filter((c, i, all) => bare(c) && all.findIndex((k) => k.x === c.x && k.y === c.y) === i);
      const trod = fill.length > 0 ? await pave(fill, id) : null;
      if (trod) parts.push(trod);
      if (!walk || (trod && !trod.ok)) {
        const way = await route(pull(from), to, id, { width });
        parts.push(way);
        if (!way.ok) return way.line;
      }
      const fresh = region.cells().filter((c) => at(c).paving !== null && !before.has(keyOf(c)));
      // The first path is the trunk: once it lies, the unpaved starting cell stops being a place to branch from.
      if (laid.length === 0 && fresh.length > 0) nodes.length = 0;
      laid.push(...fresh);
      nodes.push(...fresh);
      // A route keeps off the very cell it was sent to where that lies against something, so the last cells to it are paved here.
      if (bare(wanted) && fresh.length > 0) {
        const near = [...fresh].sort((a, b) => far(a, wanted) - far(b, wanted))[0]!;
        const turn = { x: near.x, y: wanted.y };
        const stitch = [...span(wanted, turn).cells(), ...span(turn, near).cells()].filter((c) => bare(c));
        if (stitch.length > 0) { parts.push(await pave(stitch, id)); laid.push(...stitch); nodes.push(...stitch); }
      }
      return null;
    };
    // The walk up the line of the place is laid first and whole, and everything else branches from it.
    const given = opts.trunk as { walk?: unknown } | undefined;
    const trunk = given instanceof Rect ? given : given && given.walk instanceof Rect ? given.walk : null;
    if (trunk) {
      const strip = (trunk.intersect(region) ?? trunk).cells();
      // One stair for each step the walk crosses, so a walk up stepped ground climbs every one of them.
      const upWalk = trunk.h >= trunk.w;
      const crossed = strip.filter((c) => at(c).edge === 'step' && at(c).object === null).sort((x, y) => (upWalk ? x.y - y.y : x.x - y.x));
      const flights: Cell[][] = [];
      for (const c of crossed) {
        const last = flights[flights.length - 1];
        const near = last?.[last.length - 1];
        if (last && near && Math.abs((upWalk ? c.y - near.y : c.x - near.x)) <= 1) last.push(c); else flights.push([c]);
      }
      for (const flight of flights.slice(0, 8)) { const stair = await stairAcross(flight); if (stair) parts.push(stair); }
      // A stair on the walk stands on the walk's own middle: on a half cell where the walk is three wide and the stair two.
      const along = trunk.h >= trunk.w;
      for (const o of [...state().objects.values()]) {
        const made = getCatalogItem(o.catalogId);
        if (!made || !isRamp(made)) continue;
        const { w, h } = getPlacedObjectSize(o);
        if (o.position.x > trunk.x2 || o.position.x + w <= trunk.x1 || o.position.y > trunk.y2 || o.position.y + h <= trunk.y1) continue;
        const want = along ? { x: trunk.x1 + (trunk.w - w) / 2, y: o.position.y } : { x: o.position.x, y: trunk.y1 + (trunk.h - h) / 2 };
        if (want.x === o.position.x && want.y === o.position.y) continue;
        const was = { x: o.position.x, y: o.position.y }, { catalogId, rotation } = o;
        if (!(await remove([o.id])).ok) continue;
        if (!(await put(catalogId, want, { rot: rotation })).ok) await put(catalogId, was, { rot: rotation });
      }
      // Where water lies on the line the walk divides and goes round it, clear of the planting on its bank.
      const wetOn = strip.filter((c) => at(c).water !== null || at(c).edge === 'bank');
      const round: Cell[] = [];
      if (wetOn.length > 0) {
        const seen = new Set<string>(), body: Cell[] = [], stack = [...wetOn];
        while (stack.length > 0) {
          const c = stack.pop()!;
          const a = at(c);
          if (seen.has(keyOf(c)) || !inside(c) || (a.water === null && a.edge !== 'bank')) continue;
          seen.add(keyOf(c)); body.push(c);
          for (const d of STEPS4) stack.push({ x: c.x + d.x, y: c.y + d.y });
        }
        const wet = boundsOf(body)!;
        // The walk round it lies against its bank on the walk's own level, and the bank's low planting gives way to it there.
        const near = strip.filter((c) => bare(c) && typeof at(c).level === 'number')
          .sort((a, b) => Math.abs(a.x - wet.cx) + Math.abs(a.y - wet.cy) - Math.abs(b.x - wet.cx) - Math.abs(b.y - wet.cy))[0];
        const ground = near ? at(near).level : at(body[0]!).level;
        const ring = (wet.grow(width).intersect(region) ?? wet).cells().filter((c) => !wet.contains(c.x, c.y) && at(c).level === ground && at(c).edge === null);
        const inWay = ring.map((c) => at(c)).filter((a) => typeof a.object === 'string' && palette.flowers.includes(a.object) && typeof a.objectId === 'string');
        if (inWay.length > 0) parts.push(await remove(inWay.map((a) => a.objectId as string)));
        round.push(...ring);
      }
      const firm = (c: Cell): boolean => bare(c) && typeof at(c).level === 'number';
      const fill = [...strip, ...round].filter((c, i, all) => firm(c) && all.findIndex((k) => k.x === c.x && k.y === c.y) === i);
      if (fill.length > 0) parts.push(await pave(fill, id));
      const lies = [...strip, ...round].filter((c) => at(c).paving !== null);
      if (lies.length > 0) {
        const d = SIDES[frontOf()];
        const on = new Set(lies.map(keyOf));
        const flood = (from: Cell): Cell[] => {
          const got: Cell[] = [], stack = [from], seen = new Set<string>();
          while (stack.length > 0) {
            const c = stack.pop()!;
            if (seen.has(keyOf(c)) || !on.has(keyOf(c))) continue;
            seen.add(keyOf(c)); got.push(c);
            for (const s of STEPS4) stack.push({ x: c.x + s.x, y: c.y + s.y });
          }
          return got;
        };
        const first = [...lies].sort((a, b) => (b.x * d.x + b.y * d.y) - (a.x * d.x + a.y * d.y))[0]!;
        const main = flood(first);
        nodes.length = 0; nodes.push(...main); laid.push(...lies);
        // A length of the walk cut off by a step or by what stands on the line is joined like any other part.
        const held = new Set(main.map(keyOf));
        for (const c of lies) {
          if (held.has(keyOf(c))) continue;
          const cut = flood(c);
          for (const k of cut) held.add(keyOf(k));
          const near = least(cut, (k) => Math.min(...main.map((m) => far(k, m))))!.item;
          waiting.push({ t: near, want: [near], at: [near], must: [] });
        }
      }
    }
    while (waiting.length > 0) {
      // The nearest waiting target to the network goes next, by its nearest reachable cell.
      let best: { i: number; from: Cell; to: Cell; d: number } | null = null;
      for (const [i, w] of waiting.entries()) for (const to of w.at) for (const from of nodes) {
        const d = far(from, to);
        if (!best || d < best.d) best = { i, from, to, d };
      }
      const pick = best!;
      const [w] = waiting.splice(pick.i, 1);
      if (pick.d === 0 && laid.length > 0) { joined.push(pt(pick.to)); if (through(w!.t)) nodes.push(...w!.at); continue; }
      const failed = await walkTo(pick.from, pick.to, w!.want[w!.at.indexOf(pick.to)] ?? pick.to, w!.must);
      if (failed) { missed.push(`${pt(pick.to)} (${failed})`); continue; }
      joined.push(pt(pick.to));
      if (through(w!.t)) nodes.push(...w!.at);
    }
    // Low planting a walk ran round is taken up and the walk closed over it, so no walk narrows at a flower.
    const low = new Set(palette.flowers);
    const pavedAt = (c: Cell): boolean => at(c).paving !== null;
    const caught = region.cells().filter((c) => {
      const a = at(c);
      return a.paving === null && typeof a.object === 'string' && low.has(a.object) && typeof a.objectId === 'string'
        && STEPS4.filter((d) => pavedAt({ x: c.x + d.x, y: c.y + d.y })).length >= 2
        && STEPS4.some((d) => laid.some((k) => k.x === c.x + d.x && k.y === c.y + d.y));
    });
    if (caught.length > 0) {
      const taken = await remove(caught.map((c) => at(c).objectId as string));
      if (taken.ok) parts.push(taken, await pave(caught.filter((c) => bare(c)), id));
    }
    /** The lead from the edge to the nearest paved cell: straight in from the edge, then along; a stair where a step lies across it. */
    const lead = async (d: Cell): Promise<string> => {
      const near = [...laid].sort((a, b) => far(a, d) - far(b, d))[0]!;
      const upright = d.y === region.y1 || d.y === region.y2;
      const turn = upright ? { x: d.x, y: near.y } : { x: near.x, y: d.y };
      const side = (c: Cell): Cell => (upright ? { x: c.x + 1, y: c.y } : { x: c.x, y: c.y + 1 });
      const leg = span(d, turn).cells();
      const run = [...leg, ...(width > 1 ? leg.map(side).filter(inside) : []), ...span(turn, near).cells()];
      const stair = run.some((c) => at(c).edge === 'step' && at(c).object === null) ? await stairAcross(run) : null;
      if (stair) parts.push(stair);
      const fill = run.filter((c) => bare(c) && at(c).edge !== 'step');
      if (fill.length > 0) parts.push(await pave(fill, id));
      const open = run.filter((c) => at(c).edge === 'step' && at(c).object === null).length;
      return stair ? ', with a stair where the ground steps on the way in' : open > 0 ? '; the ground steps between the edge and these paths and no stair fitted there' : '';
    };
    let led = '';
    if (!trunk && laid.length > 0 && inside(door) && start !== door) led = await lead(door);
    // Every other path that arrives is joined too, so the place is walked through and not only into.
    let also = 0;
    for (const [i, other] of (laid.length > 0 ? (trunk ? doors : doors.slice(1)) : []).entries()) {
      const d = { x: Math.round(other.x), y: Math.round(other.y) };
      if (!inside(d) || at(d).paving !== null || ((!trunk || i > 0) && far(d, door) < 8)) continue;
      const from = startOf(d);
      const failed = await walkTo([...laid].sort((a, b) => far(a, from) - far(b, from))[0]!, from, from);
      if (failed) continue;
      if (from !== d) await lead(d);
      also++;
    }
    // Each ground of the plan but the one on the line gets its group as the plan is laid out, unless the script says why not.
    const groups: string[] = [];
    const planned = opts.trunk as (Rect[] & { middle?: Rect | null }) | undefined;
    if (Array.isArray(planned) && opts.bare === undefined) {
      for (const g of planned) {
        if (!(g instanceof Rect) || (planned.middle && g.toString() === planned.middle.toString())) continue;
        const laid = await furnish(g);
        if (laid.ok && !laid.text.endsWith('already')) { parts.push(laid); groups.push(laid.line); }
      }
    }
    const furnishedNow = groups.length === 0 ? '' : `; each ground was given a group people use: ${groups.join('; ')} (furnish(g, {use}) before paths chooses the kind; {bare: 'why'} leaves the grounds without)`;
    const line = `${trunk ? `the walk up the line ${trunk.toString()} and its branches` : `from ${pt(door)}`}: joined ${joined.length} of ${joined.length + missed.length}${joined.length > 0 ? ` (${joined.join(', ')})` : ''}${led}`
      + `${also > 0 ? `, and ${also} more path${also === 1 ? '' : 's'} that arrive${also === 1 ? 's' : ''} at the selection` : ''}`
      + `${missed.length > 0 ? `; not joined: ${missed.join('; ')}` : ''}${unbuilt > 0 ? `; ${unbuilt} of the parts named was not built, so no path goes to it` : ''}${furnishedNow}`;
    return piece('paths', region, parts.length > 0 ? parts : [new Outcome({ ok: joined.length > 0, text: 'nothing to lay' })], line, { joined: joined.length, missed: missed.length });
  }

  return { paths };
}
