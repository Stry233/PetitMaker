/**
 * The floors and raised ground of a place, each built whole: a court and the way out of its openings, a road and a
 * stop on it, a terrace with its stairs, a thing on a step of its own, a house with its yard and an open plaza.
 */
import type { Rotation } from '../../../../core/model/types';
import { cellKey } from '../../../../core/grid/rect';
import { DOOR_ROTATION, ROTATION_FACING } from '../../../../core/grid/directions';
import { isRamp } from '../../../../core/model/catalog/traits';
import { getCatalogItem, getOfferedItem } from '../../../../state/catalog/catalog';
import { getPlacedObjectSize, hasGate } from '../../../../state/objects/object-geometry';
import { hasFront } from '../../reading/serialize';
import { Rect, boundsOf, spread, type Cell } from '../kit';
import { Outcome, amended } from '../outcome';
import { OPPOSITE, SIDES, STEPS4, keyOf, pt, type Side } from '../sides';
import { STAIR_RUN, type Gate, type KitBase, type Pieces } from './pieces';
import type { Furnishing } from './furnishing';

interface CourtOptions { open?: unknown; floor?: string; frame?: boolean; flower?: string; tree?: string; axis?: boolean }

interface TerraceOptions { stair?: unknown; round?: boolean; tiers?: number }

interface HomeOptions { front?: unknown }

interface StopOptions { side?: unknown }

interface CrossOptions { edge?: boolean; id?: string }

/** The least a cross is across: a walk, the floor at its centre, two quarters two cells wide and the frame. */
const CROSS_LEAST = 13;

/** The floor and raised-ground pieces of one run. */
export function createGrounds(base: KitBase, pieces: Pieces, furnishing: Furnishing) {
  const { boundsFor, framed, selected, region, state, session, span } = base.ctx;
  const { palette, carriageway, unknownId, footprint } = base.items;
  const { arrival, at, bare, open, frontOf, acrossLine, uprightPlace, firm } = base.reading;
  const { pave, plant, route, remove, put, terrain } = base.writes;
  const { sidesOf, gateOf, piece, gateList, stairAcross, aim, sideToward, streamOf, clump, edgeLine, turnOf, accentOf } = pieces;
  const { centred } = furnishing;

  async function court(target: unknown, opts: CourtOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'court');
    const framedCourt = opts.frame !== false && r.w >= 5 && r.h >= 5;
    const floor = framedCourt ? r.inset(1) : r;
    const gates = sidesOf(opts.open, [arrival(r)]).map((side) => gateOf(r, side));
    const parts: Outcome[] = [await pave(floor, opts.floor ?? palette.main)];
    // A floor large enough carries a border of the second paving, so no one surface covers the place.
    if (framedCourt && Math.min(floor.w, floor.h) >= 7 && opts.floor === undefined) parts.push(await pave(floor.ring(1), palette.curb));
    const centre = framed(floor.center(floor.w % 2 === 0 ? 2 : 1, floor.h % 2 === 0 ? 2 : 1));
    let planted = '';
    if (framedCourt) {
      // Each opening takes the accent, and where asked the line from it to the centre, so the way in reads from outside.
      const lineIn = (g: Gate): Cell[] => (opts.axis !== true || Math.min(floor.w, floor.h) < 7 ? []
        : (g.side === 'north' ? new Rect(g.rect.x1, floor.y1, g.rect.x2, centre.y1 - 1) : g.side === 'south' ? new Rect(g.rect.x1, centre.y2 + 1, g.rect.x2, floor.y2)
          : g.side === 'west' ? new Rect(floor.x1, g.rect.y1, centre.x1 - 1, g.rect.y2) : new Rect(centre.x2 + 1, g.rect.y1, floor.x2, g.rect.y2)).cells());
      // The focus stands on a patch of the accent, one cell larger than the centre all round.
      const patch = Math.min(floor.w, floor.h) >= 6 ? centre.grow(1).cells() : [];
      const openCells = [...gates.flatMap((g) => [...g.rect.cells(), ...lineIn(g)]), ...patch];
      const open = new Set(openCells.map((c) => cellKey(c.x, c.y)));
      const frame = r.ring(1).filter((c) => !open.has(cellKey(c.x, c.y)));
      // The openings take the trim, the line in and the patch the accent: small marks in two kinds on the one floor.
      const gateCells = gates.flatMap((g) => g.rect.cells());
      const gateKeys = new Set(gateCells.map((c) => cellKey(c.x, c.y)));
      parts.push(await pave(frame, palette.bed), await pave(openCells.filter((c) => !gateKeys.has(cellKey(c.x, c.y))), accentOf(r)));
      parts.push(await pave(gateCells, palette.trim));
      const flower = opts.flower ?? palette.flowers[0];
      if (flower) {
        // Every second cell counted from the nearer corner, so each side mirrors itself.
        const corner = (c: Cell): boolean => (c.x === r.x1 || c.x === r.x2) && (c.y === r.y1 || c.y === r.y2);
        const tree = opts.tree ?? palette.trees[0];
        // Planting in groups: the two cells beside each corner and the cell either side of each opening, so every side mirrors itself.
        const byCorner = (i: number, length: number): boolean => i === 1 || i === 2 || i === length - 2 || i === length - 3;
        const byGate = new Set(gates.flatMap((g) => (g.side === 'north' || g.side === 'south'
          ? [{ x: g.rect.x1 - 1, y: g.rect.y1 }, { x: g.rect.x2 + 1, y: g.rect.y1 }]
          : [{ x: g.rect.x1, y: g.rect.y1 - 1 }, { x: g.rect.x1, y: g.rect.y2 + 1 }])).map((c) => cellKey(c.x, c.y)));
        const beds = frame.filter((c) => !(tree && corner(c))
          && (byGate.has(cellKey(c.x, c.y)) || (c.y === r.y1 || c.y === r.y2 ? byCorner(c.x - r.x1, r.w) : byCorner(c.y - r.y1, r.h))));
        const grown = await plant(beds, flower);
        parts.push(grown);
        planted = ` with ${grown.done} ${flower}`;
        if (tree) {
          const stood = await plant(frame.filter(corner), tree);
          parts.push(stood);
          planted += ` and ${stood.done} ${tree} at the corners`;
        }
      }
    }
    return piece('court', r, parts, `floor ${floor.toString()}${framedCourt ? `, planted frame${planted}` : ''}, open ${gates.map((g) => `${g.side} ${g.wide} wide`).join(', ')}; centre ${centre.toString()}`,
      { floor, centre, gates: gateList(gates), group: Math.min(floor.w, floor.h) >= 6 });
  }

  /**
   * A place entered from all four sides, whole: a walk from the middle of each side to a floor at its centre, the four quarters between
   * the walks alike, on planting paving, for what the place is for, and a frame round the whole: planting in a group at each corner and
   * a fence where open level ground lies beyond, open at each walk.
   */
  async function cross(target: unknown, opts: CrossOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'cross');
    if (r.w < CROSS_LEAST || r.h < CROSS_LEAST) {
      return new Outcome({ ok: false, rect: r, text: `cross ${r.toString()}: nothing built. It wants ${CROSS_LEAST} each way for its walks, its centre and four quarters; a court suits this ground` });
    }
    const level = at(r.cx, r.cy).level;
    // A walk three wide on an odd side and two on an even one, so each lies on the middle line of its side.
    const wx = r.w % 2 === 1 ? 3 : 2, wy = r.h % 2 === 1 ? 3 : 2;
    const floor = framed(r.center(wx + 2, wy + 2));
    const up = new Rect(floor.x1 + 1, r.y1, floor.x2 - 1, r.y2), over = new Rect(r.x1, floor.y1 + 1, r.x2, floor.y2 - 1);
    const gates = (['north', 'south', 'west', 'east'] as const).map((side) => gateOf(r, side, side === 'north' || side === 'south' ? wx : wy));
    const walk = [...up.cells(), ...over.cells()].filter((c) => !floor.contains(c.x, c.y));
    const parts: Outcome[] = [await pave(walk, opts.id ?? palette.main), await pave(floor, accentOf(floor))];
    // One cell of open ground between a quarter and the walk, and between it and the frame.
    const quarter = (x1: number, y1: number, x2: number, y2: number): Rect => framed(new Rect(x1, y1, x2, y2));
    const quarters = [
      quarter(r.x1 + 2, r.y1 + 2, up.x1 - 2, over.y1 - 2), quarter(up.x2 + 2, r.y1 + 2, r.x2 - 2, over.y1 - 2),
      quarter(r.x1 + 2, over.y2 + 2, up.x1 - 2, r.y2 - 2), quarter(up.x2 + 2, over.y2 + 2, r.x2 - 2, r.y2 - 2),
    ];
    parts.push(await pave(quarters.flatMap((q) => q.cells()).filter((c) => open(c, level)), palette.bed));
    const inner = r.inset(1);
    const corners: [Cell, Cell[]][] = [
      [{ x: inner.x1, y: inner.y1 }, [{ x: inner.x1 + 1, y: inner.y1 }, { x: inner.x1, y: inner.y1 + 1 }]],
      [{ x: inner.x2, y: inner.y1 }, [{ x: inner.x2 - 1, y: inner.y1 }, { x: inner.x2, y: inner.y1 + 1 }]],
      [{ x: inner.x1, y: inner.y2 }, [{ x: inner.x1 + 1, y: inner.y2 }, { x: inner.x1, y: inner.y2 - 1 }]],
      [{ x: inner.x2, y: inner.y2 }, [{ x: inner.x2 - 1, y: inner.y2 }, { x: inner.x2, y: inner.y2 - 1 }]],
    ];
    for (const [tree, beside] of corners) parts.push(...await clump(tree, beside, level, 0));
    const fence = opts.edge === false ? [] : await edgeLine(r.ring(1), level, { within: r });
    parts.push(...fence);
    const centre = framed(floor.center(floor.w % 2 === 0 ? 2 : 1, floor.h % 2 === 0 ? 2 : 1));
    return piece('cross', r, parts,
      `walks ${wx} and ${wy} wide from the middle of each side to a floor ${floor.toString()} at the centre; four quarters alike on planting paving, `
        + `${quarters.map((q) => q.toString()).join(', ')}, for what the place is for (flowers, crops, a pool each): give all four the same call; `
        + `planting in a group at each corner${fence.length > 0 ? ' and a fence where open level ground lies beyond, open at each walk' : ''}; centre ${centre.toString()}`,
      { floor, centre, quarters, gates: gateList(gates), group: true });
  }

  /** How far a way out of a piece looks for a standing path where nothing is selected, and how long it is laid where none lies that near, in cells. */
  const WAY_OUT_REACH = 12, WAY_OUT_STUB = 3;
  /**
   * Where a way that leaves the opening `g` on `side` ends. A selection's edge is what it joins; with nothing selected there is no
   * such edge, so it joins the nearest standing path on its line, and where none lies near it ends a few cells out.
   */
  const wayOut = (g: Rect, side: Side): { to: Rect; met: string; note: string } => {
    if (selected) return { to: region, met: 'the edge of the selection', note: '' };
    const d = SIDES[side];
    const row = (k: number): Rect => g.shift(d.x * k, d.y * k);
    let k = 1;
    while (k <= WAY_OUT_REACH && region.contains(row(k).x1, row(k).y1) && !row(k).cells().some((c) => at(c).paving !== null)) k++;
    const met = k <= WAY_OUT_REACH && region.contains(row(k).x1, row(k).y1);
    const last = row(met ? k - 1 : Math.min(k - 1, WAY_OUT_STUB));
    return {
      to: last, met: met ? `the path at ${row(k).toString()}` : 'the open ground beyond it',
      note: met ? '' : `; nothing is selected and no path lies within ${WAY_OUT_REACH} cells that way, so it ends there: route(from, to) leads it on to where it should arrive`,
    };
  };

  async function approach(target: unknown, sideWord?: unknown, opts: { id?: string } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'approach');
    const known = (target instanceof Outcome && typeof target.gates === 'object' && target.gates !== null ? target.gates : {}) as Record<string, Gate>;
    const side = sidesOf(sideWord, [(Array.isArray(known) ? (known[0] as Gate | undefined)?.side : undefined) ?? arrival(r)])[0]!;
    const gate = known[side] ?? gateOf(r, side);
    const g = gate.rect;
    const out = wayOut(g, side);
    const ends = side === 'south' ? [g.x1, g.y2 + 1, g.x2, out.to.y2] : side === 'north' ? [g.x1, out.to.y1, g.x2, g.y1 - 1]
      : side === 'west' ? [out.to.x1, g.y1, g.x1 - 1, g.y2] : [g.x2 + 1, g.y1, out.to.x2, g.y2];
    const climbed = (cells: readonly Cell[]): boolean => cells.some((c) => at(c).edge === 'step' && at(c).object !== null);
    if (ends[0]! > ends[2]! || ends[1]! > ends[3]!) {
      const stair = climbed(g.cells()) ? null : await stairAcross(g.cells());
      return new Outcome({ ok: true, text: `approach ${r.toString()} ${side}: the opening is on ${out.met} already${stair ? `, and a stair now crosses the step there (${stair.line})` : ''}`, rect: g });
    }
    const strip = framed(new Rect(ends[0]!, ends[1]!, ends[2]!, ends[3]!));
    if (climbed([...g.cells(), ...strip.cells()])) return new Outcome({ ok: true, text: `approach ${r.toString()} ${side}: a stair joins this opening to the edge already`, rect: g });
    const level = at(g.x1, g.y1).level;
    const id = opts.id ?? palette.main;
    const parts: Outcome[] = [];
    if (strip.cells().every((c) => { const a = at(c); return a.level === level && a.water === null && a.edge === null; })) {
      parts.push(await pave(strip, id));
      const across = side === 'north' || side === 'south';
      const flanks = across ? [strip.shift(-1, 0).left(1), strip.shift(1, 0).right(1)] : [strip.shift(0, -1).top(1), strip.shift(0, 1).bottom(1)];
      const curbs = flanks.flatMap((line) => line.cells()).filter(bare);
      if (curbs.length > 0) parts.push(await pave(curbs, palette.curb));
    } else {
      // Ground that changes on the way: a stair where the step lies on the strip itself, else the route tool lays the stair or bridge the crossing needs.
      const d = SIDES[side];
      const near = aim(gate);
      const far = { x: d.x === 0 ? near.x : d.x > 0 ? out.to.x2 : out.to.x1, y: d.y === 0 ? near.y : d.y > 0 ? out.to.y2 : out.to.y1 };
      const stair = strip.cells().every((c) => at(c).edge === 'step' || open(c, level)) ? await stairAcross(strip.cells()) : null;
      if (stair) parts.push(stair, await pave(strip.cells().filter((c) => open(c, level)), id));
      else parts.push(await route(far, { x: near.x + d.x, y: near.y + d.y }, id, { width: Math.min(3, gate.wide) }));
    }
    return piece('approach', r, parts, `${side} opening joined to ${out.met} along ${strip.toString()}${parts.length === 1 && parts[0]!.line.startsWith('route') ? ` (${parts[0]!.line})` : ''}${out.note}`, { path: strip });
  }

  async function road(target: unknown): Promise<Outcome> {
    const r = boundsFor(target, 'road');
    const surface = carriageway();
    const along = r.w >= r.h;
    if ((along ? r.h : r.w) < 3) return piece('road', r, [await pave(r, surface)], 'too narrow for curbs, paved whole', { lane: r });
    const lane = along ? r.inset({ t: 1, b: 1 }) : r.inset({ l: 1, r: 1 });
    const curbs = along ? [r.top(1), r.bottom(1)] : [r.left(1), r.right(1)];
    const parts = [await pave(lane, surface), await pave(curbs.flatMap((c) => c.cells()), palette.curb)];
    return piece('road', r, parts, `lane ${lane.toString()} with a curb each side`, { lane, curbs });
  }

  /** Moves the stair a route laid across the three-wide way `g` onto its middle, which lies on a half cell; false where the ground refuses it and the stair stays. */
  async function centreStair(g: Gate): Promise<boolean> {
    const d = SIDES[g.side], step = g.rect.shift(d.x, d.y);
    const stair = [...state().objects.values()].find((o) => {
      const made = getCatalogItem(o.catalogId);
      if (!made || !isRamp(made)) return false;
      const { w, h } = getPlacedObjectSize(o);
      return o.position.x <= step.x2 && o.position.x + w > step.x1 && o.position.y <= step.y2 && o.position.y + h > step.y1;
    });
    if (!stair) return false;
    // A stair is placed by the cell of the level edge it climbs, which is the row or column just outside the top.
    const was = d.x === 0 ? { x: stair.position.x, y: step.y1 } : { x: step.x1, y: stair.position.y };
    const mid = d.x === 0 ? { x: g.rect.x1 + 0.5, y: step.y1 } : { x: step.x1, y: g.rect.y1 + 0.5 };
    if ((d.x === 0 ? stair.position.x : stair.position.y) === (d.x === 0 ? mid.x : mid.y)) return true;
    const { catalogId, rotation } = stair;
    if (!(await remove([stair.id])).ok) return false;
    if ((await put(catalogId, mid, { rot: rotation })).ok) return true;
    await put(catalogId, was, { rot: rotation });
    return false;
  }
  async function terrace(target: unknown, height?: number | TerraceOptions, given: TerraceOptions = {}): Promise<Outcome> {
    const asked = boundsFor(target, 'terrace');
    const opts = typeof height === 'object' && height !== null ? height : given;
    const here = at(asked.cx, asked.cy).level;
    // Unless a level is named, one above the ground it stands on.
    const level = typeof height === 'number' ? height : typeof here === 'number' ? here + 1 : 1;
    const room = { south: region.y2 - asked.y2, north: asked.y1 - region.y1, west: asked.x1 - region.x1, east: region.x2 - asked.x2 };
    // Its stair comes down toward the way into the place where there is ground for it on that side, else toward the nearest edge.
    const named = typeof opts.stair === 'string' || Array.isArray(opts.stair) ? undefined : sideToward(asked, opts.stair);
    const stairs = named ? [named] : sidesOf(opts.stair, [room[frontOf()] >= STAIR_RUN + 1 ? frontOf() : arrival(asked)]);
    // A stair needs its run of clear ground inside the selection, so the terrace gives way on that side.
    const give = (side: Side): number => (stairs.includes(side) ? Math.max(0, STAIR_RUN + 1 - room[side]) : 0);
    const cut = { l: give('west'), t: give('north'), r: give('east'), b: give('south') };
    const moved = cut.l + cut.t + cut.r + cut.b > 0;
    const ground = at(asked.cx, asked.cy).level;
    if (typeof ground === 'number' && level - ground > 1) return new Outcome({ ok: false, text: `terrace ${asked.toString()}: nothing done. A stair climbs one level and the ground here is at ${ground}; ask for level ${ground + 1}, and stand a higher terrace on that one` });
    let raised = await terrain('raise', 'mountain', moved || target instanceof Rect ? asked.inset(cut) : target, level, opts.round);
    // Raised ground wants support under its edge, which a step or a bank beside it may not give: drawn in by two cells it is tried once more.
    if (!raised.ok && asked.w >= 10 && asked.h >= 10) raised = await terrain('raise', 'mountain', asked.inset(cut).inset(2), level, opts.round);
    const top = raised.top instanceof Rect ? raised.top : null;
    // Ground that could not be raised stays as it is, and what was to stand on the terrace stands on it.
    if (!raised.ok || !top) return new Outcome({ ok: false, text: `terrace ${asked.toString()}: not raised, so the ground stays as it is and what follows stands on it (${raised.line})`, rect: asked, top: asked, level: here, gates: gateList([]) });
    const parts: Outcome[] = [raised];
    const says: string[] = moved ? ['drawn in to leave room for its stair'] : [];
    const gates: Record<string, Gate> = {};
    for (const side of stairs) {
      // Stairs are two cells wide, so the way up is too on an even edge; on an odd one it is three, with the stair on its middle.
      const odd = (d0: { x: number }): boolean => (d0.x === 0 ? top.w : top.h) % 2 === 1;
      const d = SIDES[side], g = gateOf(top, side, odd(d) ? 3 : 2);
      const head = aim(g);
      let foot = head, way: Outcome | undefined;
      // The ground beside the stair's run, which the route may pad at its foot: cleared again where it was bare before.
      const out = g.rect.shift(d.x, d.y), far = g.rect.shift(d.x * (STAIR_RUN + 1), d.y * (STAIR_RUN + 1));
      const run = new Rect(Math.min(out.x1, far.x1), Math.min(out.y1, far.y1), Math.max(out.x2, far.x2), Math.max(out.y2, far.y2));
      const flanks = (d.x === 0 ? [new Rect(run.x1 - 2, run.y1, run.x1 - 1, run.y2), new Rect(run.x2 + 1, run.y1, run.x2 + 2, run.y2)]
        : [new Rect(run.x1, run.y1 - 2, run.x2, run.y1 - 1), new Rect(run.x1, run.y2 + 1, run.x2, run.y2 + 2)])
        .filter((f) => f.cells().every((c) => at(c).paving === null));
      // The route runs on over the top by a length that differs with its direction; a landing of one size replaces it.
      const deep = g.rect.shift(-d.x * 4, -d.y * 4);
      const wx = d.x === 0 ? 1 : 0, wy = d.y === 0 ? 1 : 0;
      const head4 = new Rect(
        Math.min(g.rect.x1, deep.x1) - wx, Math.min(g.rect.y1, deep.y1) - wy, Math.max(g.rect.x2, deep.x2) + wx, Math.max(g.rect.y2, deep.y2) + wy,
      ).intersect(top);
      const clearTop = head4 !== null && head4.cells().every((c) => at(c).paving === null);
      // The run a stair wants differs by a cell with its direction, so a shorter one is tried where the long one is refused.
      for (let reach = STAIR_RUN; reach >= STAIR_RUN - 2 && !way?.ok; reach--) {
        foot = { x: head.x + d.x * reach, y: head.y + d.y * reach };
        way = await route(foot, head, palette.main, { width: Math.min(3, g.wide) });
      }
      if (!way) continue;
      parts.push(way);
      for (const f of flanks) if (f.cells().some((c) => at(c).paving !== null)) await remove(f, { kind: 'road' });
      if (way.ok && clearTop && head4) {
        await remove(head4, { kind: 'road' });
        await pave([...g.rect.cells(), ...g.rect.shift(-d.x, -d.y).cells()], palette.main);
      }
      // The foot ends one cell nearer or farther with the stair's direction; every foot is paved to the same cell.
      if (way.ok && far.cells().every((c) => at(c).paving === null && bare(c))) await pave(far, palette.main);
      const middle = !way.ok || g.wide !== 3 ? '' : await centreStair(g) ? ', on the middle of that side' : ', half a cell off the middle of that side';
      says.push(way.ok ? `stair on the ${side} from ${pt(foot)}${middle}` : `no stair on the ${side} (${way.line}); keep ${STAIR_RUN} cells clear outside that edge`);
      if (way.ok) gates[side] = { side, rect: framed(far), wide: g.wide };
    }
    // A second step of raised ground on the first, its stair on the same line, so the main thing stands two levels above the walk.
    const only = stairs.length === 1 ? stairs[0]! : null;
    if ((opts.tiers ?? 1) >= 2 && only && gates[only]) {
      const cut2 = { l: 2, t: 2, r: 2, b: 2 };
      cut2[only === 'south' ? 'b' : only === 'north' ? 't' : only === 'west' ? 'l' : 'r'] = STAIR_RUN + 1;
      cut2[only === 'south' ? 't' : only === 'north' ? 'b' : only === 'west' ? 'r' : 'l'] = 1;
      const inner = top.inset(cut2);
      const upper = inner.w >= 6 && inner.h >= 6 ? await terrace(inner, level + 1, { stair: [only] }) : null;
      if (upper?.ok && upper.top instanceof Rect) {
        return piece('terrace', top, [...parts, upper], `two steps of raised ground: level ${level}, top ${top.toString()}, ${says.join(', ')}; on it ${upper.line}`,
          { top: upper.top, lower: top, level: level + 1, gates: gateList(Object.values(gates)) });
      }
      says.push('no room for a second step on it');
    }
    return piece('terrace', top, parts, `level ${level}, top ${top.toString()}, ${says.join(', ')}`, { top, level, gates: gateList(Object.values(gates)) });
  }

  /**
   * A house or a main thing on its own step of raised ground where the ground given has room for it, its stair toward what it faces;
   * on the ground itself where it has not. The stair stays inside the ground, except on a plan's head, where it comes down onto the walk.
   */
  async function stand(id: string, target: unknown, opts: { toward?: unknown; tiers?: number } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'stand');
    const item = getOfferedItem(id);
    if (!item) return new Outcome({ ok: false, text: `stand ${id}: ${unknownId(id)}` });
    const side = sideToward(r, opts.toward) ?? frontOf();
    const f = footprint(id, 0, 0, hasFront(item) ? DOOR_ROTATION[side] : 0);
    const out = (target as { stairOut?: boolean }).stairOut === true;
    const cut = { l: 0, t: 0, r: 0, b: 0 };
    if (!out) cut[side === 'south' ? 'b' : side === 'north' ? 't' : side === 'west' ? 'l' : 'r'] = STAIR_RUN + 1;
    // Its own ground is given the parity of the thing along the stair's side, so the stair, the door and the thing stand on one line.
    const sideways = side === 'east' || side === 'west';
    if (!out && ((sideways ? r.h - f.h : r.w - f.w) % 2 !== 0)) cut[sideways ? 'b' : 'r'] += 1;
    // A head the visitor arrives behind is drawn in on both sides, so the arriving path comes round it on level ground.
    const behind = out && session.front !== undefined && arrival(region) === OPPOSITE[side];
    if (behind && (sideways ? r.h - f.h : r.w - f.w) >= 10) { cut[sideways ? 't' : 'l'] += 4; cut[sideways ? 'b' : 'r'] += 4; }
    const base = r.inset(cut);
    const raisedTo = base.w >= f.w + 2 && base.h >= f.h + 2 ? await terrace(base, { stair: [side], tiers: opts.tiers }) : null;
    const holds = (g: unknown): g is Rect => g instanceof Rect && g.w >= f.w && g.h >= f.h;
    const ground = !raisedTo?.ok ? r : holds(raisedTo.top) ? raisedTo.top : holds(raisedTo.lower) ? raisedTo.lower : base;
    const made = await centred(id, ground, { toward: opts.toward ?? side });
    const extra = made as Outcome & { front?: Cell; house?: Outcome };
    // A thing with no door is still walked to: to the cells before the middle of the side it shows.
    const shown = hasFront(item) ? side : ROTATION_FACING[0] as Side;
    const body = boundsOf(ground.cells().filter((c) => at(c).object === id));
    const d = SIDES[shown];
    const way = !made.ok || extra.front || !body ? null : shown === 'south' || shown === 'north'
      ? new Rect(body.x1 + Math.floor((body.w - 1) / 2), shown === 'south' ? body.y2 + 1 : body.y1 - 1, body.x1 + Math.ceil((body.w - 1) / 2), shown === 'south' ? body.y2 + 1 : body.y1 - 1)
      : new Rect(shown === 'east' ? body.x2 + 1 : body.x1 - 1, body.y1 + Math.floor((body.h - 1) / 2), shown === 'east' ? body.x2 + 1 : body.x1 - 1, body.y1 + Math.ceil((body.h - 1) / 2));
    const door = extra.front ? { front: extra.front, house: extra.house ?? made } : way ? { front: { x: way.x1 + d.x * 0, y: way.y1 }, way: framed(way) } : {};
    return piece('stand', r, raisedTo ? [raisedTo, made] : [made], `${raisedTo?.ok ? `${raisedTo.line}; ` : 'on the ground as it is; '}${made.line}`,
      { ...door, ...(raisedTo?.ok ? { terrace: raisedTo, top: raisedTo.top } : {}) });
  }

  /** An open floor with a shaped outline: round, or free where rounds run together, in the one main paving, with low planting set about its rim. */
  async function plaza(target: unknown, opts: { shape?: 'round' | 'free'; rim?: boolean; id?: string } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'plaza');
    const level = at(r.cx, r.cy).level;
    const inner = r.inset(1);
    if (typeof level !== 'number' || inner.w < 5 || inner.h < 5) return new Outcome({ ok: false, text: `plaza ${r.toString()}: nothing done. A shaped floor wants 7 by 7 of level ground` });
    const rounds: { x: number; y: number; rx: number; ry: number }[] = [];
    const cx = (inner.x1 + inner.x2) / 2, cy = (inner.y1 + inner.y2) / 2;
    const next = streamOf(`plaza ${inner.w}x${inner.h}`);
    if (opts.shape === 'free') {
      // A body on the exact middle with a bay run into each of its four sides, so the floor has a figure and stays alike about both its lines.
      const body = { x: cx, y: cy, rx: inner.w * (0.32 + next() * 0.06), ry: inner.h * (0.32 + next() * 0.06) };
      rounds.push(body);
      const sa = Math.min(inner.w / 2 - body.rx * 0.55, inner.h * (0.18 + next() * 0.08));
      const sl = Math.min(inner.h / 2 - body.ry * 0.55, inner.w * (0.18 + next() * 0.08));
      const ax = inner.w / 2 - sa, ay = inner.h / 2 - sl;
      rounds.push({ x: cx - ax, y: cy, rx: sa, ry: sa }, { x: cx + ax, y: cy, rx: sa, ry: sa });
      rounds.push({ x: cx, y: cy - ay, rx: sl, ry: sl }, { x: cx, y: cy + ay, rx: sl, ry: sl });
    } else {
      rounds.push({ x: cx, y: cy, rx: inner.w / 2 + 0.3, ry: inner.h / 2 + 0.3 });
    }
    const within = (c: Cell): boolean => rounds.some((o) => ((c.x - o.x) / o.rx) ** 2 + ((c.y - o.y) / o.ry) ** 2 <= 1);
    const may = (c: Cell): boolean => within(c) && open(c, level);
    const floor = inner.cells().filter((c) => may(c) && may(acrossLine(c, inner)));
    if (floor.length < 20) return new Outcome({ ok: false, text: `plaza ${r.toString()}: nothing done. The ground here is not open enough for a floor; give it other ground` });
    const on = new Set(floor.map(keyOf));
    const STEPS8: readonly Cell[] = [...STEPS4, { x: 1, y: 1 }, { x: 1, y: -1 }, { x: -1, y: 1 }, { x: -1, y: -1 }];
    // The floor is drawn, not filled: a border in the second paving along its outline, a ring of it about the centre where the floor is wide,
    // and a patch of the accent on the exact middle under its focus.
    const border = floor.filter((c) => STEPS8.some((d) => !on.has(keyOf({ x: c.x + d.x, y: c.y + d.y }))));
    const body0 = rounds[0]!;
    const turn = (c: Cell): number => Math.sqrt(((c.x - cx) / body0.rx) ** 2 + ((c.y - cy) / body0.ry) ** 2);
    const band = 0.9 / Math.max(3, Math.min(body0.rx, body0.ry));
    const ring = Math.min(body0.rx, body0.ry) >= 6 ? floor.filter((c) => Math.abs(turn(c) - 0.55) <= band / 2) : [];
    const patch = inner.center(inner.w % 2 === 1 ? 3 : 2, inner.h % 2 === 1 ? 3 : 2).cells().filter((c) => on.has(keyOf(c)));
    const drawn = new Set([...border, ...ring, ...patch].map(keyOf));
    const main = opts.id ?? palette.main;
    const made = await pave(floor.filter((c) => !drawn.has(keyOf(c))), main);
    const parts0: Outcome[] = [made];
    const second = palette.curb !== main ? palette.curb : palette.accent;
    const same = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y;
    const lined = [...border, ...ring].filter((c, i, all) => all.findIndex((k) => same(k, c)) === i && !patch.some((k) => same(k, c)));
    if (lined.length > 0) parts0.push(await pave(lined, second));
    if (patch.length > 0) parts0.push(await pave(patch, accentOf(r)));
    const nearFloor = (c: Cell): boolean => STEPS4.some((d) => on.has(keyOf({ x: c.x + d.x, y: c.y + d.y })));
    // Where a walk may come to the floor: on each side, its outermost paved cell nearest the middle of that side.
    const shore = (['north', 'south', 'west', 'east'] as const).flatMap((side) => {
      const d = SIDES[side];
      const best = [...floor].sort((a, b) => (b.x * d.x + b.y * d.y) - (a.x * d.x + a.y * d.y)
        || (Math.abs(a.x - r.cx) + Math.abs(a.y - r.cy)) - (Math.abs(b.x - r.cx) + Math.abs(b.y - r.cy)))[0];
      return best ? [best] : [];
    });
    const clearOf = (c: Cell): boolean => shore.every((k) => Math.abs(k.x - c.x) > 2 || Math.abs(k.y - c.y) > 2);
    const rimAt = (c: Cell): boolean => !on.has(keyOf(c)) && open(c, level) && nearFloor(c) && clearOf(c) && region.inset(3).contains(c.x, c.y);
    const rim = r.cells().filter((c) => rimAt(c) && rimAt(acrossLine(c, r)));
    const says: string[] = [ring.length > 0 ? 'a border and a ring in the second paving' : 'a border in the second paving'];
    if (opts.rim !== false && palette.flowers.length > 0) {
      const flower = palette.flowers[Math.floor(next() * palette.flowers.length)]!;
      // Every second cell counted outward from both middle lines, so the four quarters carry the same planting.
      const off = (c: Cell): number => Math.floor(Math.abs(2 * c.x - r.x1 - r.x2) / 2) + Math.floor(Math.abs(2 * c.y - r.y1 - r.y2) / 2);
      const set = rim.filter((c) => off(c) % 2 === 0);
      if (set.length > 0) { parts0.push(await plant(set, flower)); says.push(`${flower} about its rim`); }
    }
    const span0 = (v: number): [number, number] => [Math.ceil(v - 0.01), Math.floor(v + 0.01)];
    const [mx1, mx2] = span0(cx), [my1, my2] = span0(cy);
    const centre = framed(new Rect(Math.min(mx1, mx2), Math.min(my1, my2), Math.max(mx1, mx2), Math.max(my1, my2)));
    const done = parts0.reduce((n0, p0) => n0 + p0.done, 0);
    return piece('plaza', r, parts0, `a ${opts.shape === 'free' ? 'free' : 'round'} floor over ${done} cells, ${says.join(', ')}; centre ${centre.toString()}`,
      { centre, shore, level, sideways: !uprightPlace(), group: true,
        floor: framed(new Rect(
          Math.round(cx - body0.rx * 0.7), Math.round(cy - body0.ry * 0.7), Math.round(cx + body0.rx * 0.7), Math.round(cy + body0.ry * 0.7),
        )) });
  }
  /** A house and its yard: raised ground at the back with the house on it, a stair in line with its door, a court below, the way in and a fence round. */
  async function home(target: unknown, id: string, opts: HomeOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'home');
    const item = getOfferedItem(id);
    if (!item || !hasGate(item)) return new Outcome({ ok: false, text: `home ${r.toString()}: ${item ? `${id} has no door, and a home takes a house` : unknownId(id)}` });
    const front = sidesOf(opts.front, [arrival(r)])[0]!;
    const d = SIDES[front];
    type Doored = Rect & { door?: Cell; front?: Cell };
    const rot = ([0, 90, 180, 270] as Rotation[]).find((q) => {
      const f = footprint(id, 0, 0, q) as Doored;
      return f.door !== undefined && f.front !== undefined && f.front.x - f.door.x === d.x && f.front.y - f.door.y === d.y;
    });
    const upright = front === 'north' || front === 'south';
    const L = upright ? r.h : r.w, W = upright ? r.w : r.h;
    const level = at(r.cx, r.cy).level;
    const f0 = footprint(id, 0, 0, rot ?? 0) as Doored;
    const deep = upright ? f0.h : f0.w, wide = upright ? f0.w : f0.h;
    const uneven = r.inset(1).cells().filter((c) => !firm(c, level)).length;
    if (rot === undefined || typeof level !== 'number' || L < deep + 14 || W < Math.max(12, wide + 8) || uneven > r.area / 10) {
      return new Outcome({ ok: false, text: `home ${r.toString()}: nothing done. It wants level ground ${Math.max(12, wide + 8)} across and ${deep + 14} toward the front for ${id}; on less, a terrace or a court with the house put on it` });
    }
    // A cell by its distance from the back (u) and across (v); the house faces the front.
    const cell = (u: number, v: number): Cell => (front === 'south' ? { x: r.x1 + v, y: r.y1 + u } : front === 'north' ? { x: r.x1 + v, y: r.y2 - u }
      : front === 'east' ? { x: r.x1 + u, y: r.y1 + v } : { x: r.x2 - u, y: r.y1 + v });
    const box = (u1: number, v1: number, u2: number, v2: number): Rect => span(cell(u1, v1), cell(u2, v2));
    const topEnd = deep + 4;
    const raised = await terrace(box(2, 2, topEnd, W - 3), level + 1, { stair: front });
    const top = raised.top instanceof Rect ? raised.top : null;
    if (!raised.ok || !top) return raised;
    const parts: Outcome[] = [raised];
    // The house one row from the back, its door in line with the stair.
    const gate = gateOf(top, front, 2).rect;
    const doorAt = upright ? f0.door!.x : f0.door!.y, g1 = upright ? gate.x1 : gate.y1, g2 = upright ? gate.x2 : gate.y2;
    const middle = upright ? (top.x1 + top.x2 + 1) / 2 : (top.y1 + top.y2 + 1) / 2;
    const across = [g1 - doorAt, g2 - doorAt].sort((a, b) => Math.abs(a + wide / 2 - middle) - Math.abs(b + wide / 2 - middle))[0]!;
    const spot = front === 'south' ? { x: across, y: top.y1 + 1 } : front === 'north' ? { x: across, y: top.y2 - deep }
      : front === 'east' ? { x: top.x1 + 1, y: across } : { x: top.x2 - deep, y: across };
    const house = await put(id, spot, { rot });
    parts.push(house);
    const stood = footprint(id, spot.x, spot.y, rot) as Doored;
    if (house.ok && stood.front) {
      // The walk from the door to the head of the stair.
      const edge = front === 'south' ? { x: stood.front.x, y: top.y2 } : front === 'north' ? { x: stood.front.x, y: top.y1 }
        : front === 'east' ? { x: top.x2, y: stood.front.y } : { x: top.x1, y: stood.front.y };
      const band = upright ? span({ x: gate.x1, y: stood.front.y }, { x: gate.x2, y: edge.y })
        : span({ x: stood.front.x, y: gate.y1 }, { x: edge.x, y: gate.y2 });
      const walk = [...span(stood.front, edge).cells(), ...band.cells()];
      parts.push(await pave(walk.filter((c) => at(c).object === null && at(c).level === level + 1), palette.main));
    }
    // The court below, open toward the stair and toward the front, and joined to the edge of the selection.
    const yard = await court(box(topEnd + 2, 1, L - 2, W - 2), { open: [front, OPPOSITE[front]] });
    parts.push(yard);
    if (yard.ok) parts.push(await approach(yard, front));
    // Ground beside the house, for what its owner keeps there.
    const hA1 = upright ? stood.x1 : stood.y1, hA2 = upright ? stood.x2 : stood.y2;
    const tA1 = upright ? top.x1 : top.y1, tA2 = upright ? top.x2 : top.y2;
    const side = (a1: number, a2: number): Rect => (upright ? new Rect(a1, top.y1 + 1, a2, top.y2 - 1) : new Rect(top.x1 + 1, a1, top.x2 - 1, a2));
    const yards = [side(tA1 + 1, hA1 - 2), side(hA2 + 2, tA2 - 1)].filter((y) => y.w >= 2 && y.h >= 2).map(framed);
    // Planting in groups at the back corners of the raised ground, and a fence round the whole.
    const corners: [Cell, Cell[]][] = upright
      ? [[{ x: top.x1, y: front === 'south' ? top.y1 : top.y2 }, [{ x: top.x1 + 1, y: front === 'south' ? top.y1 : top.y2 }]],
        [{ x: top.x2, y: front === 'south' ? top.y1 : top.y2 }, [{ x: top.x2 - 1, y: front === 'south' ? top.y1 : top.y2 }]]]
      : [[{ x: front === 'east' ? top.x1 : top.x2, y: top.y1 }, [{ x: front === 'east' ? top.x1 : top.x2, y: top.y1 + 1 }]],
        [{ x: front === 'east' ? top.x1 : top.x2, y: top.y2 }, [{ x: front === 'east' ? top.x1 : top.x2, y: top.y2 - 1 }]]];
    for (const [tree, beside] of corners) parts.push(...await clump(tree, beside, level + 1, 0));
    // The fence stands where open level ground lies beyond; a step or water closes a side by itself.
    const fence = await edgeLine(r.ring(1), level, { within: r });
    parts.push(...fence);
    return piece('home', r, parts,
      `${house.ok ? `${id} on raised ground ${top.toString()} at level ${level + 1}, facing ${front}, its door joined by a stair to` : `raised ground ${top.toString()} without the house (${house.line}), and`} a court below `
        + `${yard.ok && yard.floor instanceof Rect ? yard.floor.toString() : ''} with the way in from the ${front} and ${fence.length > 0 ? 'a fence along the sides where open level ground lies beyond' : 'no fence, since a step or water closes every side'}; .yards are the ground beside the house, .centre the middle of the court`,
      { house: stood, top, level: level + 1, floor: yard.floor, centre: yard.centre, yards, gates: yard.gates });
  }
  /** A stop on a through road: the lane, a bay drawn out of it, a walk past and a platform behind, with the places its shelter and seats take. */
  async function stop(target: unknown, opts: StopOptions = {}): Promise<Outcome> {
    const r = boundsFor(target, 'stop');
    const along = r.w >= r.h;
    const asked = sidesOf(opts.side, [])[0];
    const first = turnOf % 2 === 0;
    const waiting: Side = along ? (asked === 'north' || asked === 'south' ? asked : first ? 'north' : 'south')
      : (asked === 'west' || asked === 'east' ? asked : first ? 'west' : 'east');
    const length = along ? r.w : r.h, depth = along ? r.h : r.w;
    if (length < 12 || depth < 11) {
      const lane = await road(r);
      return amended(lane, { text: `${lane.line}; a stop wants 12 along the road and 11 across, so this is the road alone` });
    }
    // A cell by its place along the road (a) and its distance from the far edge toward the waiting side (d).
    const cell = (a: number, d: number): Cell => (waiting === 'south' ? { x: r.x1 + a, y: r.y1 + d } : waiting === 'north' ? { x: r.x1 + a, y: r.y2 - d }
      : waiting === 'east' ? { x: r.x1 + d, y: r.y1 + a } : { x: r.x2 - d, y: r.y1 + a });
    const box = (a1: number, d1: number, a2: number, d2: number): Rect => span(cell(a1, d1), cell(a2, d2));
    const level = at(r.cx, r.cy).level;
    const ok = (c: Cell): boolean => open(c, level);
    const verge = depth >= 16 ? 2 : 1, lanes = 3;
    const kerb = verge, laneFrom = verge + 1, laneTo = verge + lanes, walkFrom = laneTo + 1, walkTo = laneTo + 2, floorFrom = walkTo + 1, floorTo = depth - 2;
    let bayLong = Math.max(6, Math.min(10, Math.round(length / 3)));
    if ((length - bayLong) % 2 !== 0) bayLong++;
    const bayFrom = (length - bayLong) / 2, bayTo = bayFrom + bayLong - 1;
    const floorA = Math.max(1, bayFrom - 4), floorB = Math.min(length - 2, bayTo + 4);
    const surface = carriageway();
    // The walk, the platform and its edge strip never take the lane's own surface, or the road would read as one slab.
    const others = [palette.curb, palette.main, palette.accent, palette.bed].filter((id) => id !== surface);
    const walkway = others[0] ?? palette.curb, platform = others.find((id) => id !== walkway) ?? walkway;
    const edging = others.find((id) => id !== walkway && id !== platform) ?? walkway;
    const lane = box(0, laneFrom, length - 1, laneTo), bay = box(bayFrom, walkFrom, bayTo, walkTo), floor = box(floorA, floorFrom, floorB, floorTo);
    const walkCells = box(0, walkFrom, length - 1, walkTo).cells().filter((c) => !bay.contains(c.x, c.y));
    const strip = box(bayFrom, floorFrom, bayTo, floorFrom);
    const parts: Outcome[] = [
      await pave([...lane.cells(), ...bay.cells()].filter(ok), surface),
      await pave([...box(0, kerb, length - 1, kerb).cells(), ...walkCells].filter(ok), walkway),
      await pave(floor.cells().filter((c) => ok(c) && !strip.contains(c.x, c.y)), platform),
      await pave(strip.cells().filter(ok), edging),
    ];
    // Things on the platform stand at its back and face the road.
    const rot: Rotation = DOOR_ROTATION[OPPOSITE[waiting]];
    const middle = length % 2 === 0 ? 4 : 3, middleFrom = (length - middle) / 2;
    const centre = box(middleFrom, floorTo, middleFrom + middle - 1, floorTo);
    const ends = [box(floorA, floorFrom + 1, floorA + 2, floorTo), box(floorB - 2, floorFrom + 1, floorB, floorTo)];
    const marked = [palette.trim, palette.accent].find((id) => id !== surface && id !== platform && id !== edging);
    if (marked) parts.push(await pave(ends.flatMap((e) => e.cells()).filter((c) => firm(c, level) && at(c).object === null), marked));
    // A fence line behind the platform, the backdrop its seats stand against.
    parts.push(...await edgeLine(box(floorA, depth - 1, floorB, depth - 1).cells(), level, { id: palette.rail }));
    // Groups of planting on the ground either side of the platform and along the far verge.
    let n = 0;
    for (const a of [1, length - 2]) {
      const inward = a === 1 ? 1 : -1;
      if (Math.abs(a - (a === 1 ? floorA : floorB)) < 3) continue;
      parts.push(...await clump(cell(a, floorTo - 1), [cell(a + inward, floorTo - 1), cell(a, floorTo - 2)], level, n));
    }
    n++;
    if (verge >= 1) {
      // As many groups as mirror about the middle of the road.
      const count = Math.max(2, Math.floor(length / 8));
      const along0 = spread(1, length - 2, length % 2 === 0 && count % 2 === 1 ? count + 1 : count, 1);
      for (const a of along0) parts.push(...await clump(cell(a, 0), verge > 1 ? [cell(a, 1)] : [], level, n));
    }
    return piece('stop', r, parts,
      `a through road ${lane.toString()} with a bay ${bay.toString()} on its ${waiting} side, a walk past it and a platform ${floor.toString()} behind; its shelter goes on .centre and seats beside it, facing the road, a stall on either of .ends`,
      { lane, bay, platform: floor, floor, centre, ends, rot, facing: rot, side: waiting });
  }

  return { court, approach, road, terrace, stand, plaza, home, stop, cross };
}

export type Grounds = ReturnType<typeof createGrounds>;
