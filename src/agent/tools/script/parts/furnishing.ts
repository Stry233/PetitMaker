/**
 * What stands on a ground once it is made: a furniture group with a purpose, things in matched pairs, on the middle
 * and down both sides of a walk, and the planting that frames it.
 */
import type { Rotation } from '../../../../core/model/types';
import { cellKey } from '../../../../core/grid/rect';
import { DOOR_ROTATION, ROTATION_FACING } from '../../../../core/grid/directions';
import { isRamp } from '../../../../core/model/catalog/traits';
import { SET_KINDS, setSummary, type SetKind } from '../../../../tools/sets';
import { getCatalogItem, getOfferedItem } from '../../../../state/catalog/catalog';
import { getPlacedObjectSize, hasHalfStep } from '../../../../state/objects/object-geometry';
import { hasFront } from '../../reading/serialize';
import { Rect, type Cell } from '../kit';
import { Outcome } from '../outcome';
import { OPPOSITE, SIDES, STEPS4, keyOf, mirroredTurn, pt, turnToward, type Side } from '../sides';
import type { KitBase, Pieces } from './pieces';

/** The furnishing and planting pieces of one run. */
export function createFurnishing(base: KitBase, pieces: Pieces) {
  const { boundsFor, region, cellsIn, session, state, span, mirrorFrame } = base.ctx;
  const { palette, fits, unknownId, turnFor, footprint } = base.items;
  const { at, bare, uprightPlace, frontOf, acrossLine, arrival } = base.reading;
  const { plant, pave, remove, set, put } = base.writes;
  const { streamOf, piece, lineBox, sidesOf, gateOf, clump, gateList, openBeyond, rimOf, gatesIn } = pieces;

  /** Whether a cell lies against a stair, where nothing may stand in the way of whoever climbs it. */
  const besideStair = (c: Cell): boolean => STEPS4.some((d) => {
    const o = at(c.x + d.x, c.y + d.y).object;
    const made = typeof o === 'string' ? getCatalogItem(o) : undefined;
    return made !== undefined && isRamp(made);
  });
  /**
   * Planting for the ground left over, as a pattern: groups of a tree with low planting about it on a lattice set out from the middle line
   * of `target`, each group with its image across that line, so the two sides of the place are planted alike.
   */
  async function grove(target: unknown, opts: { trees?: string[]; flowers?: string[]; share?: number; pitch?: number } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'grove');
    const trees = opts.trees ?? palette.trees, flowers = opts.flowers ?? palette.flowers;
    const share = Math.max(0.2, Math.min(1, opts.share ?? 0.6));
    const next = streamOf(`grove ${r.w}x${r.h}`);
    const pitch = Math.max(3, Math.min(8, opts.pitch ?? 4 + Math.floor(next() * 2)));
    // The cells along the edge of the selection are left for what closes it.
    const within = region.inset(1);
    const wanted = new Set(cellsIn(target).filter((c) => within.contains(c.x, c.y)).map(keyOf));
    const taken = new Set<string>();
    const freeAt = (c: Cell): boolean => wanted.has(keyOf(c)) && !taken.has(keyOf(c)) && bare(c) && typeof at(c).level === 'number'
      && STEPS4.every((d) => at(c.x + d.x, c.y + d.y).paving === null) && !besideStair(c);
    const byId = new Map<string, Cell[]>();
    const add = (id: string, c: Cell): void => { taken.add(keyOf(c)); byId.set(id, [...(byId.get(id) ?? []), c]); };
    const upright = uprightPlace(), front = frontOf();
    const Wg = upright ? r.w : r.h, Lg = upright ? r.h : r.w;
    // a runs across the line; l runs from the back of the ground (the side away from the way in) to its front.
    const cell = (a: number, l: number): Cell => (upright ? { x: r.x1 + a, y: front === 'south' ? r.y1 + l : r.y2 - l }
      : { x: front === 'east' ? r.x1 + l : r.x2 - l, y: r.y1 + a });
    const tall = trees[Math.floor(next() * Math.max(1, trees.length))], other = trees.length > 1 ? trees[(trees.indexOf(tall!) + 1) % trees.length] : tall;
    const low = flowers[Math.floor(next() * Math.max(1, flowers.length))];
    const low2 = flowers.length > 1 ? flowers[(flowers.indexOf(low!) + 1) % flowers.length] : low;
    const isTree = (id: string): boolean => trees.includes(id);
    /** One thing at (a, l) and at its image across the line, or neither. */
    const both = (id: string | undefined, a: number, l: number): boolean => {
      if (!id || a < 0 || l < 0 || a > Wg - 1 - a || l > Lg - 1) return false;
      const cells = a === Wg - 1 - a ? [cell(a, l)] : [cell(a, l), cell(Wg - 1 - a, l)];
      if (!cells.every(freeAt) || (isTree(id) && !cells.every((c) => fits(id, new Rect(c.x, c.y, c.x, c.y)).length > 0))) return false;
      for (const c of cells) add(id, c);
      return true;
    };
    let groups = 0;
    const count = (ok: boolean): void => { if (ok) groups += 2; };
    // The ground is framed, not filled: tall things at its back corners with low planting in an L before them, low things at its front corners,
    // a clump at one pitch down both sides, a screen across the back, and its middle left open.
    count(both(tall, 1, 1) && (both(low, 2, 1), both(low, 1, 2), true));
    count(both(low2, 1, Lg - 2) && (both(low2, 2, Lg - 2), both(low2, 1, Lg - 3), true));
    let turn = 0;
    for (let l = 1 + pitch; l <= Lg - 2 - Math.ceil(pitch / 2); l += pitch, turn++) count(both(turn % 2 === 0 ? other : tall, 1, l) && (both(low, 2, l), true));
    for (let a = 1 + pitch, k = 0; a <= (Wg - 1) / 2; a += pitch, k++) count(both(k % 2 === 0 ? other : tall, a, 1) && (both(low, a, 2), true));
    if (share >= 0.5) for (let a = 1 + pitch; a <= (Wg - 1) / 2; a += pitch) count(both(low2, a, Lg - 2) && (both(low2, a + 1, Lg - 2), true));
    // A full planting adds a second line of clumps inside the first.
    if (share >= 0.75) {
      for (let l = 1 + pitch; l <= Lg - 2 - Math.ceil(pitch / 2); l += pitch) count(both(low2, 1 + pitch, l) && (both(low, 2 + pitch, l), true));
    }
    const parts: Outcome[] = [];
    for (const [id, cells] of byId) {
      const grown = await plant(cells, id);
      parts.push(grown);
      // A plant the map refused (a load limit) takes its image across the line with it, so the two sides stay alike.
      const lone = grown.skipped.map((k) => at(acrossLine(k, r)).objectId).filter((o): o is string => typeof o === 'string');
      if (lone.length > 0) await remove(lone);
    }
    const done = region.cells().filter((c) => taken.has(keyOf(c)) && at(c).object !== null).length;
    // A ground with nothing on it but this frame is said to be so, for a frame round a lawn is no part of a place.
    const holds = (c: Cell): boolean => { const a = at(c); return a.paving !== null || a.water !== null || (a.object !== null && !taken.has(keyOf(c))); };
    const used = r.cells().filter(holds).length;
    const lawn = r.w >= 6 && r.h >= 6 && used < r.w * r.h * 0.06
      ? '; this ground holds nothing yet but its frame: give it its use now (furnish(g) lays a group people use there; or a floor with a focus and seats, or water with an island)' : '';
    if (done === 0) {
      // Nothing planted is said with its reason and with what does plant here.
      const here = r.cells().filter((c) => wanted.has(keyOf(c)));
      const paved = here.filter((c) => at(c).paving !== null || STEPS4.some((d) => at(c.x + d.x, c.y + d.y).paving !== null)).length;
      const stood = here.filter((c) => at(c).object !== null).length;
      const edged = here.filter((c) => typeof at(c).level !== 'number' || at(c).water !== null).length;
      return piece('grove', r, [new Outcome({ ok: false, text: 'no free ground' })],
        `nothing planted. A grove frames open ground and wants bare cells clear of paving at the corners and along the sides of ${r.toString()}; of its ${here.length} cells `
        + `${paved} are paved or beside paving, ${stood} hold things and ${edged} are on water or a step. Give it a lawn, or set single plants with plant(cells, id)`, { groups: 0 });
    }
    return piece('grove', r, parts.length > 0 ? parts : [new Outcome({ ok: false, text: 'no free ground' })],
      `${done} plants in ${groups} groups, set out alike on both sides of its middle line${lawn}`, { groups });
  }

  /** The groups a ground is furnished with when the script names no use, each something a person does there. */
  const QUIET_GROUPS: readonly SetKind[] = ['lounge', 'tea-pavilion', 'picnic', 'arbour', 'swing', 'dining', 'flower-row', 'overlook', 'sun-deck'];

  /**
   * A group of furniture with a purpose on the clear, unpaved part of a ground: beside a house, on raised ground, on a lawn.
   * A ground the line of the place crosses takes the group on both sides of it, alike; a ground to one side takes it once, and its
   * twin takes the same kind; grounds that are not twins take different kinds.
   */
  async function furnish(target: unknown, opts: { use?: string } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'furnish');
    const had = (session.furnished ?? []).some(([x1, y1, x2, y2]) => r.x1 <= x2 && r.x2 >= x1 && r.y1 <= y2 && r.y2 >= y1);
    if (had) return new Outcome({ ok: true, text: `furnish ${r.toString()}: this ground has its group already` });
    const line = session.line;
    // The ground before a building's front stays open, or the group would stand in its door.
    const ways = new Set<string>();
    for (const o of state().objects.values()) {
      const item = getCatalogItem(o.catalogId);
      const { w, h } = getPlacedObjectSize(o);
      if (!item || !hasFront(item) || Math.min(w, h) < 3) continue;
      const d = SIDES[ROTATION_FACING[o.rotation]];
      const x0 = Math.floor(o.position.x), y0 = Math.floor(o.position.y);
      for (let k = 1; k <= (d.x !== 0 ? w : h) + 4; k++) {
        for (let x = x0; x < x0 + w; x++) for (let y = y0; y < y0 + h; y++) ways.add(cellKey(x + d.x * k, y + d.y * k));
      }
    }
    const clear = (c: Cell): boolean => region.contains(c.x, c.y) && bare(c) && typeof at(c).level === 'number' && !besideStair(c) && !ways.has(cellKey(c.x, c.y));
    // The largest clear rectangle of one level within a part of the ground, at least four cells by three.
    const largest = (within: Rect): Rect | null => {
      let best: Rect | null = null, area = 0;
      for (let top = within.y1; top <= within.y2; top++) {
        const keep = new Map<number, unknown>();
        for (let x = within.x1; x <= within.x2; x++) keep.set(x, clear({ x, y: top }) ? at(x, top).level : undefined);
        for (let bot = top; bot <= within.y2; bot++) {
          for (let x = within.x1; x <= within.x2; x++) {
            if (keep.get(x) !== undefined && !(clear({ x, y: bot }) && at(x, bot).level === keep.get(x))) keep.set(x, undefined);
          }
          for (let x = within.x1, from = -1; x <= within.x2 + 1; x++) {
            const on = x <= within.x2 && keep.get(x) !== undefined && (from < 0 || keep.get(x) === keep.get(from));
            if (on) { if (from < 0) from = x; continue; }
            const wide = x - from, deep = bot - top + 1;
            const fits = from >= 0 && Math.min(wide, deep) >= 3 && Math.max(wide, deep) >= 4;
            if (fits && wide * deep > area) { area = wide * deep; best = new Rect(from, top, x - 1, bot); }
            from = x <= within.x2 && keep.get(x) !== undefined ? x : -1;
          }
        }
      }
      return best;
    };
    // No group is larger than a corner people sit in: the part of the clear ground nearest the line, or its middle.
    const corner = (free: Rect, toward: Side | null): Rect => {
      const w = Math.min(free.w, 9), h = Math.min(free.h, 7);
      const x1 = toward === 'east' ? free.x2 - w + 1 : toward === 'west' ? free.x1 : free.x1 + Math.floor((free.w - w) / 2);
      const y1 = toward === 'south' ? free.y2 - h + 1 : toward === 'north' ? free.y1 : free.y1 + Math.floor((free.h - h) / 2);
      return new Rect(x1, y1, x1 + w - 1, y1 + h - 1);
    };
    const mid2 = line ? (line.upright ? r.x1 + r.x2 + 1 : r.y1 + r.y2 + 1) : 0;
    const astride = line !== undefined && Math.abs(mid2 - line.mid2) <= 2;
    // Which side of the line the ground lies on gives the way its group looks: toward the line.
    const toward: Side | null = !line ? null : line.upright ? (mid2 < line.mid2 ? 'east' : 'west') : (mid2 < line.mid2 ? 'south' : 'north');
    const before = line ? Math.floor(line.mid2 / 2) - 2 : 0;
    const half = !astride || !line ? r : line.upright ? new Rect(r.x1, r.y1, before, r.y2) : new Rect(r.x1, r.y1, r.x2, before);
    const free = half.w >= 3 && half.h >= 3 ? largest(half) : null;
    if (!free) return new Outcome({ ok: false, text: `furnish ${r.toString()}: no clear ground of four cells by three; a floor is furnished by centred() and pair()` });
    const facing: Side = astride && line ? (line.upright ? 'east' : 'south') : toward ?? frontOf();
    const spot = corner(free, facing);
    // Twins lie at the same place along the line and take the same kind; any other ground takes a kind not yet used in this place.
    const along = line?.upright === false ? `${spot.x1}:${spot.w}` : `${spot.y1}:${spot.h}`;
    const used = session.groups ?? {};
    const asked = String(opts.use ?? '').toLowerCase();
    const named = (SET_KINDS as readonly string[]).includes(asked) ? [asked as SetKind] : [];
    const next = streamOf(`furnish ${along}`);
    const drawn = [...QUIET_GROUPS].map((k) => ({ k, lot: next() })).sort((x, y) => x.lot - y.lot).map((x) => x.k);
    const fresh = drawn.filter((k) => !Object.values(used).includes(k));
    const order = used[along] ? [used[along] as SetKind] : [...named, ...fresh, ...drawn].slice(0, 3);
    for (const kind of order) {
      const made = await set(kind, spot, { facing });
      if (!made.ok) continue;
      session.groups = { ...(session.groups ?? {}), [along]: kind };
      const parts = [made];
      let both = '';
      if (astride && line) {
        const a = acrossLine({ x: spot.x1, y: spot.y1 }, lineBox(line)), b = acrossLine({ x: spot.x2, y: spot.y2 }, lineBox(line));
        const twin = span(a, b);
        const image = await set(kind, twin, { facing: OPPOSITE[facing] });
        if (image.ok) { parts.push(image); both = ` and the same at ${twin.toString()} across the line`; }
      }
      session.furnished = [...(session.furnished ?? []), [r.x1, r.y1, r.x2, r.y2]];
      return piece('furnish', r, parts, `a ${kind} group (${setSummary(kind)}) at ${spot.toString()}, open to the ${facing}${both}`, { kind });
    }
    return new Outcome({ ok: false, text: `furnish ${r.toString()}: no group fitted the clear ground at ${spot.toString()}; set(kind, r) lays one where you choose` });
  }

  /** A thing in matched pairs down both sides of a walk at one pitch, each turned to the walk: lamps, trees or seats that give a line its rhythm. */
  async function flank(id: string, target: unknown, opts: { pitch?: number; off?: number } = {}): Promise<Outcome> {
    if (!getOfferedItem(id)) return new Outcome({ ok: false, text: `flank ${id}: ${unknownId(id)}` });
    const held = target as { walk?: unknown };
    const walk = held && held.walk instanceof Rect ? held.walk : boundsFor(target, 'flank');
    const upright = walk.h >= walk.w;
    const pitch = Math.max(3, Math.min(12, Math.round(opts.pitch ?? 6))), off = Math.max(1, Math.min(3, Math.round(opts.off ?? 1)));
    const long = upright ? walk.h : walk.w;
    const parts: Outcome[] = [];
    let pairs = 0;
    // Set out from the middle of the walk's length, so the first and last pair stand as far from its two ends.
    const count = Math.floor((long - 2) / pitch) + 1, first = Math.floor((long - (count - 1) * pitch) / 2);
    for (let k = 0; k < count; k++) {
      const l = first + k * pitch;
      const a = upright ? { x: walk.x1 - off, y: walk.y1 + l } : { x: walk.x1 + l, y: walk.y1 - off };
      const b = upright ? { x: walk.x2 + off, y: walk.y1 + l } : { x: walk.x1 + l, y: walk.y2 + off };
      const on = upright ? { x: walk.cx, y: walk.y1 + l } : { x: walk.x1 + l, y: walk.cy };
      const spots = [a, b].map((c) => {
        const rot = turnFor(id, c, on) ?? 0;
        const f = footprint(id, c.x, c.y, rot);
        // The far one is moved out by its own size, so both stand the same distance off the walk.
        const at0 = c === a ? (upright ? { x: c.x - f.w + 1, y: c.y } : { x: c.x, y: c.y - f.h + 1 }) : c;
        const legal = fits(id, new Rect(at0.x, at0.y, at0.x + f.w - 1, at0.y + f.h - 1), { rot }).some((p0) => p0.x === at0.x && p0.y === at0.y);
        return { at0, rot, ok: bare(at0) && legal };
      });
      if (!spots.every((sp) => sp.ok)) continue;
      for (const sp of spots) parts.push(await put(id, sp.at0, { rot: sp.rot }));
      pairs++;
    }
    return piece('flank', walk, parts.length > 0 ? parts : [new Outcome({ ok: false, text: 'no free ground beside it' })],
      `${pairs} pair${pairs === 1 ? '' : 's'} of ${id} down both sides of ${walk.toString()}, ${pitch} apart`, { pairs });
  }

  async function hedge(target: unknown, opts: { open?: unknown; id?: string; groups?: boolean; sides?: unknown } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'hedge');
    const id = opts.id ?? palette.fence;
    if (!id) return new Outcome({ ok: false, text: `hedge ${r.toString()}: the catalogue has no fence` });
    // Sides named make it a line between two grounds; none named, the whole edge.
    const sides = opts.sides === undefined || opts.sides === null ? undefined : sidesOf(opts.sides, []);
    const ring = rimOf(r, sides && sides.length > 0 ? sides : undefined);
    const crossed = ring.filter((c) => at(c).paving !== null).length;
    // A path that crosses the line is its opening; where none does, the middle of the arrival side stays open.
    const gates = (crossed > 0 && opts.open === undefined) || sides ? [] : sidesOf(opts.open, [arrival(r)]).map((side) => gateOf(r, side));
    const open = new Set(gates.flatMap((g) => g.rect.cells()).map((c) => cellKey(c.x, c.y)));
    const free = ring.filter((c) => !open.has(cellKey(c.x, c.y)) && bare(c));
    // The fence stands where open level ground lies beyond; a step or water closes a side by itself.
    const line = free.filter((c) => openBeyond(c, r));
    const closed = free.length - line.length;
    const grown = line.length > 0 ? await plant(line, id) : new Outcome({ ok: false, text: `hedge ${r.toString()}: a step or water closes every side named, so no fence stands` });
    const gated = grown.ok ? await gatesIn(r, id, sides && sides.length > 0 ? sides : undefined) : [];
    // Behind the line, planting in groups: one at each corner and one each side of the middle of a long side, each with its mirror image.
    const inner = r.inset(1), level = at(r.cx, r.cy).level;
    const groups: Outcome[] = [];
    if (opts.groups !== false && !(sides && sides.length > 0) && inner.w >= 6 && inner.h >= 6) {
      const spots: [Cell, Cell[]][] = [
        [{ x: inner.x1, y: inner.y1 }, [{ x: inner.x1 + 1, y: inner.y1 }, { x: inner.x1, y: inner.y1 + 1 }]],
        [{ x: inner.x2, y: inner.y1 }, [{ x: inner.x2 - 1, y: inner.y1 }, { x: inner.x2, y: inner.y1 + 1 }]],
        [{ x: inner.x1, y: inner.y2 }, [{ x: inner.x1 + 1, y: inner.y2 }, { x: inner.x1, y: inner.y2 - 1 }]],
        [{ x: inner.x2, y: inner.y2 }, [{ x: inner.x2 - 1, y: inner.y2 }, { x: inner.x2, y: inner.y2 - 1 }]],
      ];
      if (inner.w >= 16) {
        const q = Math.floor(inner.w / 4);
        for (const y of [inner.y1, inner.y2]) for (const x of [inner.x1 + q, inner.x2 - q]) spots.push([{ x, y }, [{ x: x - 1, y }, { x: x + 1, y }]]);
      }
      if (inner.h >= 16) {
        const q = Math.floor(inner.h / 4);
        for (const x of [inner.x1, inner.x2]) for (const y of [inner.y1 + q, inner.y2 - q]) spots.push([{ x, y }, [{ x, y: y - 1 }, { x, y: y + 1 }]]);
      }
      for (const [i, [tree, beside]] of spots.entries()) groups.push(...await clump(tree, beside, level, i < 4 ? 0 : 1));
    }
    const grouped = groups.reduce((n, g) => n + g.done, 0);
    return piece('hedge', r, [grown, ...gated, ...groups], `${grown.done} ${id} along ${sides && sides.length > 0 ? `its ${sides.join(' and ')} side${sides.length === 1 ? '' : 's'}` : 'the edge'}${closed > 0 ? ` (none on ${closed} cells a step or water closes)` : ''}${gated.length > 0 ? `, ${gated.length} gate${gated.length === 1 ? '' : 's'} where paving crosses it` : ''}${grouped > 0 ? ` and ${grouped} plants in groups behind it` : ''}, open where ${crossed > 0 ? `paving crosses it (${crossed} cells)` : ''}${gates.length > 0 ? `${crossed > 0 ? ' and ' : ''}${gates.map((g) => `the ${g.side} side's middle, ${g.wide} wide`).join(', ')}` : ''}`,
      { gates: gateList(gates) });
  }

  /** One thing in the middle of `target`: a court's focus on its centre. */
  async function centred(id: string, target: unknown, opts: { rot?: Rotation; toward?: unknown; alone?: boolean } = {}): Promise<Outcome> {
    const r = target instanceof Outcome && target.centre instanceof Rect ? target.centre : boundsFor(target, 'centred');
    if (!getOfferedItem(id)) return new Outcome({ ok: false, text: `centred ${id}: ${unknownId(id)}` });
    // A piece whose things face one way (a stop's face its road) turns its focus that way.
    const rot = turnFor(id, { x: r.cx, y: r.cy }, opts.toward) ?? opts.rot ?? (target instanceof Outcome && typeof target.rot === 'number' ? target.rot as Rotation : 0);
    const f = footprint(id, 0, 0, rot);
    // On a floor both ways count; elsewhere only the way across the line of the place, which is where a thing is seen to be off it.
    const focus = target instanceof Outcome && target.centre instanceof Rect;
    const oddX = (r.w - f.w) % 2 !== 0, oddY = (r.h - f.h) % 2 !== 0;
    const faced = hasFront(getOfferedItem(id)) ? ROTATION_FACING[rot] : null;
    const odd = focus ? oddX || oddY : (faced ? faced === 'north' || faced === 'south' : uprightPlace()) ? oddX : oddY;
    // An even thing in an odd place has its middle on a half cell, where only a thing that stands on half cells can go.
    const exact = odd && hasHalfStep(getOfferedItem(id)!) ? await put(id, r.x1 + (r.w - f.w) / 2, r.y1 + (r.h - f.h) / 2, { rot }) : null;
    const made = exact?.ok ? exact : await put(id, r.x1 + Math.floor((r.w - f.w) / 2), r.y1 + Math.floor((r.h - f.h) / 2), { rot });
    const says = !made.ok || !odd ? '' : exact?.ok ? '; on the exact middle, on a half cell' : '; half a cell off the middle, since one is even and the other odd';
    // A house gives the cell before its door, where a path to it ends.
    const front = made.ok ? (made as Outcome & { front?: Cell }).front : undefined;
    // On a floor made to hold a focus the thing stands in a group: low planting at the four corners about it, each on planting
    // paving, all four or none, so the centre is a composition and the seats a pair gives it look at more than one thing.
    const group: Outcome[] = [];
    const low = palette.flowers[1] ?? palette.flowers[0];
    if (made.ok && !front && low && opts.alone !== true && target instanceof Outcome && target.group === true) {
      const stood = made.at as Cell, level = at(r.cx, r.cy).level;
      const x1 = Math.floor(stood.x) - 1, y1 = Math.floor(stood.y) - 1, x2 = Math.ceil(stood.x + f.w), y2 = Math.ceil(stood.y + f.h);
      const corners = [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x1, y: y2 }, { x: x2, y: y2 }];
      const free = (c: Cell): boolean => { const a = at(c); return a.object === null && a.level === level && a.water === null && a.edge === null; };
      if (corners.every(free)) {
        const bed = await pave(corners, palette.bed);
        if (bed.ok) group.push(bed, await plant(corners, low));
      }
    }
    const grouped = group.length > 1 && group[1]!.ok ? `; ${group[1]!.done} ${low} at the corners about it, so it stands in a group ({alone: true} leaves it by itself)` : '';
    return piece('centred', r, [made, ...group], `${made.line}${says}${grouped}`, front ? { front, house: made } : {});
  }

  /** A matched pair: the item at its first legal place in `target` and again at that place's mirror image. */
  async function pair(id: string, target: unknown, opts: { axis?: 'x' | 'y'; within?: Rect; rot?: Rotation; toward?: unknown } = {}): Promise<Outcome> {
    if (!getOfferedItem(id)) return new Outcome({ ok: false, text: `pair ${id}: ${unknownId(id)}` });
    const legalAt = (a: Cell, f: Rect, rot: Rotation): boolean =>
      fits(id, new Rect(a.x, a.y, a.x + f.w - 1, a.y + f.h - 1), { rot }).some((p) => p.x === a.x && p.y === a.y);
    // Given a lake, a seat in each of its two bays, at the edge nearer the water and facing it.
    if (target instanceof Outcome && Array.isArray(target.bays) && target.bays.length >= 2 && target.bays.length % 2 === 0 && opts.axis === undefined) {
      const all = target.bays as Rect[];
      const [first, second] = all;
      const sideways = first!.x1 !== second!.x1;
      const rots: Rotation[] = [turnToward(first!, second!), turnToward(second!, first!)];
      const parts: Outcome[] = [], cells: Cell[] = [];
      for (const [n, bay] of all.entries()) {
        const i = n % 2;
        const f = footprint(id, 0, 0, rots[i]!);
        const inner = sideways ? { x: i === 0 ? bay.x2 - f.w + 1 : bay.x1, y: bay.y1 + Math.floor((bay.h - f.h) / 2) }
          : { x: bay.x1 + Math.floor((bay.w - f.w) / 2), y: i === 0 ? bay.y2 - f.h + 1 : bay.y1 };
        parts.push(await put(id, inner, { rot: rots[i]! }));
        cells.push(inner);
      }
      return piece('pair', first!, parts, `${id} at ${cells.map(pt).join(', ')}, one in each bay and facing the water`, { cells });
    }
    // Given a stop, the pair stands either side of its centre at the back of the platform and faces the road.
    if (target instanceof Outcome && target.platform instanceof Rect && target.centre instanceof Rect && typeof target.rot === 'number' && opts.axis === undefined) {
      const c = target.centre, rot = target.rot as Rotation;
      const f = footprint(id, 0, 0, rot);
      const across = rot === 0 || rot === 180;
      for (let gap = 1; gap <= 4; gap++) {
        const a = across ? { x: c.x1 - gap - f.w, y: rot === 0 ? c.y1 : c.y2 - f.h + 1 } : { x: rot === 90 ? c.x1 : c.x2 - f.w + 1, y: c.y1 - gap - f.h };
        const b = across ? { x: c.x2 + gap + 1, y: a.y } : { x: a.x, y: c.y2 + gap + 1 };
        if (!legalAt(a, f, rot) || !legalAt(b, f, rot)) continue;
        const parts = [await put(id, a, { rot }), await put(id, b, { rot })];
        return piece('pair', target.platform, parts, `${id} at ${pt(a)} and ${pt(b)}, either side of the centre and facing the road`, { cells: [a, b] });
      }
    }
    // Given a court, the pair flanks its centre and faces it, as near as both sides allow: across the line the walk runs on where the floor says which that is.
    if (target instanceof Outcome && target.centre instanceof Rect && target.floor instanceof Rect && opts.axis === undefined) {
      const c = target.centre, floor = target.floor, sideways = target.sideways === true;
      const half = hasHalfStep(getOfferedItem(id)!);
      const mid = (lo: number, size: number, own: number): number => lo + (half ? (size - own) / 2 : Math.floor((size - own) / 2));
      const turns: [Rotation, Rotation] = sideways ? [DOOR_ROTATION.south, DOOR_ROTATION.north] : [DOOR_ROTATION.east, DOOR_ROTATION.west];
      const f = footprint(id, 0, 0, turns[0]);
      const legal = (a: Cell, rot: Rotation): boolean => [Math.floor, Math.ceil].every((snap) => {
        const w = { x: snap(a.x), y: snap(a.y) };
        return fits(id, new Rect(w.x, w.y, w.x + f.w - 1, w.y + f.h - 1), { rot }).some((p) => p.x === w.x && p.y === w.y);
      });
      for (let gap = 2; (sideways ? c.y1 - gap - f.h + 1 >= floor.y1 : c.x1 - gap - f.w + 1 >= floor.x1); gap++) {
        const first = sideways ? { x: mid(c.x1, c.w, f.w), y: c.y1 - gap - f.h + 1 } : { x: c.x1 - gap - f.w + 1, y: mid(c.y1, c.h, f.h) };
        const second = sideways ? { x: first.x, y: c.y2 + gap } : { x: c.x2 + gap, y: first.y };
        if (!legal(first, turns[0]) || !legal(second, turns[1])) continue;
        const parts = [await put(id, first, { rot: turns[0] }), await put(id, second, { rot: turns[1] })];
        return piece('pair', floor, parts, `${id} at ${pt(first)} and ${pt(second)}, either side of the centre and facing it`, { cells: [first, second] });
      }
    }
    const r = boundsFor(target, 'pair');
    const axis = opts.axis ?? 'x';
    const fronted = hasFront(getOfferedItem(id));
    // What both look at is named once; the first one's turn decides its footprint, and so where it fits.
    const rot = turnFor(id, { x: r.cx, y: r.cy }, opts.toward) ?? opts.rot ?? 0;
    const first = fits(id, r, { rot })[0];
    if (!first) return new Outcome({ ok: false, text: `pair ${id} in ${r.toString()}: no legal place there` });
    const f = footprint(id, first.x, first.y, rot);
    const image = r.mirror(axis, mirrorFrame(r, opts.within));
    const second = axis === 'x' ? { x: r.x1 + image.x2 - f.x2, y: first.y } : { x: first.x, y: r.y1 + image.y2 - f.y2 };
    // The second is the first one's mirror image, its front included.
    const twin = fronted ? mirroredTurn(rot, axis) : rot;
    const parts = [await put(id, first, { rot })];
    const apartFromFirst = axis === 'x' ? Math.abs(second.x - first.x) >= f.w : Math.abs(second.y - first.y) >= f.h;
    if (apartFromFirst) parts.push(await put(id, second, { rot: twin }));
    const faced = fronted && apartFromFirst ? `, facing ${ROTATION_FACING[rot]}${twin === rot ? '' : ` and ${ROTATION_FACING[twin]}`}` : '';
    return piece('pair', r, parts, `${id} at ${pt(first)}${apartFromFirst ? ` and its mirror image at ${pt(second)}${faced}` : ', which sits on the axis, so one'}`, { cells: [first, ...(apartFromFirst ? [second] : [])] });
  }

  /** Matched planting: one species in groups of three across `target`, and the mirror image of each plant. */
  async function beds(target: unknown, opts: { id?: string; axis?: 'x' | 'y'; within?: Rect } = {}): Promise<Outcome> {
    const r = boundsFor(target, 'beds');
    const id = opts.id ?? palette.flowers[1] ?? palette.flowers[0];
    if (!id) return new Outcome({ ok: false, text: `beds ${r.toString()}: the catalogue has no flower` });
    const axis = opts.axis ?? 'x';
    const image = r.mirror(axis, mirrorFrame(r, opts.within));
    // Groups of three in an L, four cells apart, so the bed reads as clumps with ground between them.
    const own = r.cells().filter((c) => { const dx = (c.x - r.x1) % 4, dy = (c.y - r.y1) % 4; return (dx === 0 && dy <= 1) || (dx === 1 && dy === 0); });
    const twin = image.intersect(r) ? [] : own.map((c) => (axis === 'x' ? { x: r.x1 + image.x2 - c.x, y: c.y } : { x: c.x, y: r.y1 + image.y2 - c.y }));
    const grown = await plant([...own, ...twin], id);
    return piece('beds', r, [grown], `${grown.done} ${id} in ${r.toString()}${twin.length > 0 ? ` and its mirror image ${image.toString()}` : ''}`, { image });
  }

  return { grove, furnish, flank, hedge, centred, pair, beds };
}

export type Furnishing = ReturnType<typeof createFurnishing>;
