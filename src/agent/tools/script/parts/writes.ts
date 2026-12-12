/**
 * The plain writes of the kit: one call of a script as the tool calls that make it, cut to the selection and kept
 * off the room a stair needs, with one line saying what landed and what was skipped and why.
 */
import type { Rotation } from '../../../../core/model/types';
import { cellKey } from '../../../../core/grid/rect';
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { isCoatingItem, isCrossing, isRamp, rampDropLayers } from '../../../../core/model/traits';
import { CATEGORIES, ItemCategory } from '../../../../config/catalog/categories';
import { getAllItems, getCatalogItem, getOfferedItem, getRoadMaterials, isWildPlanting } from '../../../../state/catalog';
import { getObjectIndex } from '../../../../state/object-index';
import { getPlacedObjectSize, hasHalfStep } from '../../../../state/object-geometry';
import { groundUnder, hasFront } from '../../reading/serialize';
import { leftSince, ownStep, takeBackEntries } from '../../stroke';
import { terrainRectUnder } from '../../cells';
import { groundLevels } from '../../../../view/map2d/capture/ground-levels';
import { Rect, boundsOf, isFullRect, type Cell } from '../kit';
import { Outcome, amended, shortReason, skippedText, type Skipped } from '../outcome';
import { SIDES, SIDE_WORDS, isCell, pt, split, turnToward, unique } from '../sides';
import { type Ledge } from './reading';
import type { KitContext } from '../context';
import type { Items } from './items';
import type { Reading } from './reading';


/** The kinds of thing `remove` takes by name, the game's categories; an item id names one item. */
export const REMOVE_KINDS: readonly string[] = Object.values(ItemCategory);
/** The kinds laid as ground cover rather than placed item by item: what a removal that names no kind leaves down. */
const PAVING_KINDS: readonly string[] = CATEGORIES.filter((category) => !category.placement).map((category) => category.id);
const THING_KINDS: readonly string[] = REMOVE_KINDS.filter((kind) => !PAVING_KINDS.includes(kind));
/** What `remove` does with the paving, in the words its help and the script instructions share. */
export const REMOVE_PAVING_RULE = `paving stays unless kind is ${PAVING_KINDS.map((kind) => `'${kind}'`).join(' or ')} or r covers the whole selection with no kind named, which clears it`;

export interface RouteOptions { width?: number; within?: unknown }

interface PutOptions { rot?: Rotation; rotation?: Rotation; toward?: unknown }

/** The plain writes of one run. */
export function createWrites(ctx: KitContext, items: Items, reading: Reading) {
  const { guard, state, cellsIn, invoke, journal, session, framed, rectOf, region, span, pointOf, deps, boundsFor } = ctx;
  const { mainPaving, find, unknownId, turnFor, footprint, fits, facingNote, doorLine, lookedAt, palette } = items;
  const { offLandings, whyNot, landings, landingUnder, at, ledges, climbed, stairBars, stairEnds, forgetLandings, isLedge, sites } = reading;

  /** `cells` cut to the selection, the rest as skipped. */
  function inRegion(cells: readonly Cell[]): { inside: Cell[]; outside: Skipped[] } {
    const g = guard();
    const inside: Cell[] = [], outside: Skipped[] = [];
    for (const c of unique(cells)) {
      if (!state().cells[c.y]?.[c.x]) outside.push({ ...c, why: 'off the map' });
      else if (g && !g.has(c)) outside.push({ ...c, why: 'outside the selection' });
      else inside.push(c);
    }
    return { inside, outside };
  }

  const shapeArgs = (cells: readonly Cell[]): Record<string, unknown> => {
    const b = boundsOf(cells)!;
    return isFullRect(cells) ? { shape: 'rect', x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 } : { shape: 'cells', cells: cells.map((c) => ({ x: c.x, y: c.y })) };
  };

  async function terrain(verb: string, kind: 'mountain' | 'water' | 'erase', target: unknown, level: number, round = false): Promise<Outcome> {
    const given = cellsIn(target);
    const within = inRegion(given);
    const dry = kind === 'water' ? offLandings(within.inside, 1) : { free: within.inside, held: [] };
    const inside = dry.free, outside = [...within.outside, ...dry.held];
    const bounds = boundsOf(given)?.toString() ?? 'no cells';
    const where = given.length === 0 || isFullRect(given) ? bounds : `${given.length} cells within ${bounds}`;
    if (inside.length === 0) return new Outcome({ ok: false, skipped: outside, text: `${verb} ${where}: nothing done, ${outside[0]?.why ?? 'no cells given'}` });
    const result = kind === 'erase'
      ? await invoke('erase_terrain', shapeArgs(inside), true)
      : await invoke('paint_terrain', { ...shapeArgs(inside), terrain: kind, elevation: level, ...(round ? { smooth: 'round' } : {}) }, true);
    const landed = journal[journal.length - 1]!.landed;
    const reads = (c: Cell): boolean => {
      const g = groundUnder(state(), c.x, c.y);
      if (kind === 'erase' || (kind === 'mountain' && level === 0)) return g.kind === 'bare';
      return g.kind === kind && g.elevation === level;
    };
    const reason = result.isError || !landed ? shortReason(result.content) : 'left as it was';
    const [taken, left] = split(inside, (c) => landed && reads(c));
    if (kind === 'water') session.wet = [...(session.wet ?? []), ...taken.map((c) => cellKey(c.x, c.y))];
    const skipped = [...outside, ...left.map((c) => ({ ...c, why: whyNot(c, reason) }))];
    const top = framed(boundsOf(taken));
    const whole = top !== null && isFullRect(taken);
    const text = taken.length === 0
      ? `${verb} ${where}: nothing landed. ${reason}`
      : `${verb} ${where}: ${taken.length}/${inside.length + outside.length} cells${kind === 'erase' ? ' flat' : ` at level ${level}`}`
        + `${round ? ', corners softened' : ''}${whole || top!.toString() === bounds ? '' : `, within ${top!.toString()}`}${skippedText(skipped)}`;
    // Ground shaped into a new level keeps room for the stair that reaches it, and says where.
    const gained = kind === 'water' || !top ? [] : landings().filter((l) => l.ledge.rect.intersect(top.grow(1)) !== null).slice(0, 2);
    const room = gained.length === 0 ? '' : `${text.endsWith('.') ? '' : '.'}${gained.map((l) => ` ${l.text}`).join('')}`;
    return new Outcome({
      ok: taken.length > 0, done: taken.length, skipped, text: `${text}${room}`, ...(top ? { top, rect: top } : {}), level,
      ...(gained[0] ? { landing: gained[0].rect, ledge: gained[0].ledge } : {}),
    });
  }

  async function pool(target: unknown, opts: { level?: number; round?: boolean } = {}): Promise<Outcome> {
    const r = rectOf(target, 'pool(r)');
    const holdsAt = (level: number) => (c: Cell): boolean => {
      const g = groundUnder(state(), c.x, c.y);
      return (g.kind === 'mountain' || g.kind === 'water') && g.elevation === level;
    };
    const centre = groundUnder(state(), r.cx, r.cy);
    const level = opts.level ?? (centre.kind === 'mountain' || centre.kind === 'water' ? centre.elevation : 0);
    if (level <= 0) {
      const made = await terrain('pool', 'water', r, 0, opts.round);
      return amended(made, { water: made.top, level: 0 });
    }
    const holds = holdsAt(level);
    // Water held at a level needs ground of that level on every side, so a cell is flooded only where its whole surround holds.
    const wet = (c: Cell): boolean => { const here = groundUnder(state(), c.x, c.y); return here.kind === 'water' && here.elevation === level; };
    const flood = r.cells().filter((c) => wet(c) || new Rect(c.x - 1, c.y - 1, c.x + 1, c.y + 1).cells().every(holds));
    if (flood.length > 0 && flood.every(wet)) {
      const water = framed(boundsOf(flood));
      return new Outcome({ ok: true, done: 0, level, water, top: water, rect: water, text: `pool ${r.toString()}: already water at level ${level} over ${water!.toString()}; nothing changed` });
    }
    if (flood.length > 0) {
      const made = await terrain('pool', 'water', flood, level, opts.round);
      const kept = flood.length < r.area ? `; ${r.area - flood.length} edge cells stay ground so the terrace holds the water` : '';
      return amended(made, { text: `${made.line}${kept}`, water: made.top, level });
    }
    // No terrace of that level stands here: a raised pool court, its rim one cell outside the water where the selection allows.
    const g = guard();
    const rim = r.grow(1).cells().every((c) => !g || g.has(c)) ? r.grow(1) : r;
    if (rim.w < 3 || rim.h < 3) return new Outcome({ ok: false, text: `pool ${r.toString()}: too small for a rim and water inside the selection`, level });
    const held = landingUnder(rim.grow(1));
    if (held) return new Outcome({ ok: false, landing: held.rect, ledge: held.ledge, level, text: `pool ${r.toString()}: nothing landed. ${held.why}` });
    const result = await invoke('sink_pool', { x1: rim.x1, y1: rim.y1, x2: rim.x2, y2: rim.y2, elevation: level, smooth: opts.round ? 'round' : 'rect' }, true);
    const water = rim.inset(1);
    const filled = water.cells().filter(wet);
    if (result.isError || filled.length === 0) return new Outcome({ ok: false, text: `pool ${r.toString()}: nothing landed. ${shortReason(result.content)}`, level });
    return new Outcome({
      ok: true, done: filled.length, level, water, rim,
      text: `pool ${r.toString()}: raised pool at level ${level}, water ${water.toString()} inside a rim ${rim.toString()}`,
    });
  }

  async function fall(target: unknown, sideWord: string = 'south', opts: { length?: number; width?: number } = {}): Promise<Outcome> {
    const p = rectOf(target, 'fall(pool, side)');
    const side = SIDE_WORDS[String(sideWord).toLowerCase()];
    if (!side) throw new Error(`fall side must be north, south, east or west, got ${String(sideWord)}`);
    const d = SIDES[side];
    const asked = opts.width ?? 3;
    let width = Math.min(5, Math.max(2, asked));
    const reachOut = Math.max(3, opts.length ?? 6);
    const fallCells = (): number => groundLevels(state(), terrainRectUnder(region)).falls;
    const fallsBefore = fallCells();
    const s = state();
    const wetCells = p.cells().filter((c) => groundUnder(s, c.x, c.y).kind === 'water');
    const source = wetCells.length > 0 ? boundsOf(wetCells)! : null;
    const here = source ? groundUnder(s, source.cx, source.cy) : null;
    if (!source || !here || here.kind !== 'water' || here.elevation < 1) {
      return new Outcome({ ok: false, text: `fall ${side} from ${p.toString()}: no raised water there; make it with pool(r, {level}) on raised ground first` });
    }
    const level = here.elevation;
    // The source lies a cell inside the pool's edge on that side; the course runs out until the ground is lower.
    // A carved channel of odd width lies half a cell up and left of its waypoints, an even one on them: the width's parity
    // and the waypoint are chosen so the fall sits on the pool's own centre line.
    const twice = d.x === 0 ? source.x1 + source.x2 : source.y1 + source.y2;
    const odd = twice % 2 !== 0;
    if ((width % 2 !== 0) !== odd) width = width < 5 ? width + 1 : width - 1;
    const mid = odd ? (twice + 1) / 2 : twice / 2;
    const edge = { x: d.x > 0 ? source.x2 : d.x < 0 ? source.x1 : mid, y: d.y > 0 ? source.y2 : d.y < 0 ? source.y1 : mid };
    const start = { x: edge.x - d.x * Math.min(1, source.w - 1), y: edge.y - d.y * Math.min(1, source.h - 1) };
    const g = guard();
    let foot: Cell | null = null;
    let blocked = '';
    for (let k = 1; k <= 30 && !foot; k++) {
      const c = { x: edge.x + d.x * k, y: edge.y + d.y * k };
      if (!s.cells[c.y]?.[c.x] || (g && !g.has(c))) { blocked = 'the raised ground runs to the edge of the selection on that side; leave three or more lower cells beyond it'; break; }
      const ground = groundUnder(s, c.x, c.y);
      if (ground.kind === 'bare' || ((ground.kind === 'mountain' || ground.kind === 'water') && ground.elevation < level)) foot = c;
    }
    if (!foot) return new Outcome({ ok: false, text: `fall ${side} from ${p.toString()}: ${blocked || 'found no lower ground within 30 cells on that side'}` });
    // The mouth: into lower water where the course meets some, else `reachOut` cells out, kept three cells inside the selection for the basin a dry end opens into.
    let end = foot;
    for (let k = 1; k < reachOut + 4; k++) {
      const c = { x: foot.x + d.x * k, y: foot.y + d.y * k };
      const margin = { x: c.x + d.x * 3, y: c.y + d.y * 3 };
      if (!s.cells[margin.y]?.[margin.x] || (g && !g.has(margin))) break;
      end = c;
      const ground = groundUnder(s, c.x, c.y);
      if (ground.kind === 'water' && ground.elevation < level && k >= 2) break;
      if (k >= reachOut - 1 && ground.kind !== 'water') break;
    }
    const result = await invoke('carve_river', { points: [start, end], width, smooth: 'round' }, true);
    // Counted on the ground itself: a fall is there when the map draws one, whatever the carving reported.
    const falling = fallCells() - fallsBefore;
    if (result.isError) return new Outcome({ ok: false, text: `fall ${side} from ${p.toString()}: nothing landed. ${shortReason(result.content)}` });
    const around = width + 2;
    const reachCells = new Rect(foot.x, foot.y, end.x, end.y).grow(around)
      .cells().filter((c) => { const ground = groundUnder(state(), c.x, c.y); return ground.kind === 'water' && ground.elevation < level; });
    // The whole body of lower water the fall now feeds, a pool it ran into included.
    const body: Cell[] = [], seen = new Set<string>(), open = [...reachCells];
    while (open.length > 0 && body.length < 4000) {
      const c = open.pop()!;
      if (seen.has(cellKey(c.x, c.y))) continue;
      seen.add(cellKey(c.x, c.y));
      const ground = groundUnder(state(), c.x, c.y);
      if (ground.kind !== 'water' || ground.elevation >= level) continue;
      body.push(c);
      open.push({ x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 });
    }
    const lower = framed(boundsOf(body));
    const clamped = asked === width ? '' : asked > 5 || asked < 2 ? ` (asked ${asked}; a fall is 2 to 5 wide)` : ` (asked ${asked}; ${width} sits on the pool's centre line)`;
    return new Outcome({
      ok: falling > 0, done: Math.max(0, falling), level, mouth: end, ...(lower ? { lower } : {}),
      text: `fall ${side} from pool ${source.toString()}: ${falling > 0 ? `a waterfall now drops over the terrace edge near ${pt(foot)}` : 'water was carved but the map shows no new fall'}, `
        + `${width} wide${clamped}, its channel from ${pt(start)} to ${pt(end)}${lower ? `; the water below it spans ${lower.toString()}` : ''}`,
    });
  }

  /** The longest list one build_road call lays. */
  const ROAD_CHUNK = 400;

  /** A script that writes the id before the place means the same thing. */
  const idLast = (target: unknown, id: unknown): [unknown, string | undefined] =>
    (typeof target === 'string' && id !== undefined && typeof id !== 'string' ? [id, target] : [target, id as string | undefined]);
  async function pave(first: unknown, second?: string): Promise<Outcome> {
    const [target, given] = idLast(first, second);
    const id = given ?? mainPaving();
    const roads = getRoadMaterials().map((m) => m.id);
    const asked = cellsIn(target);
    const where = boundsOf(asked)?.toString() ?? 'no cells';
    if (!roads.includes(id)) {
      const near = find(String(id).replace(/[-_]/g, ' '), { category: 'road', limit: 5 }).map((i) => i.id);
      return new Outcome({ ok: false, text: `pave ${where}: "${id}" is not a paving; pavings: ${(near.length > 0 ? near : roads.slice(0, 8)).join(', ')}` });
    }
    const { inside, outside } = inRegion(asked);
    let reason = 'refused';
    const before = new Set(inside.filter((c) => at(c).paving === id).map((c) => cellKey(c.x, c.y)));
    for (let i = 0; i < inside.length; i += ROAD_CHUNK) {
      const chunk = inside.slice(i, i + ROAD_CHUNK);
      const result = await invoke('build_road', { catalogId: id, shape: 'cells', cells: chunk.map((c) => ({ x: c.x, y: c.y })), smooth: 'off' }, true);
      if (result.isError || /Skipped cells/.test(result.content)) reason = shortReason(result.content.split('\n').slice(1).join('\n')) || shortReason(result.content);
    }
    const [laid, unlaid] = split(inside, (c) => at(c).paving === id);
    const skipped = [...outside, ...unlaid.map((c) => ({ ...c, why: whyNot(c, reason, id) }))];
    const fresh = laid.filter((c) => !before.has(cellKey(c.x, c.y))).length;
    return new Outcome({
      ok: laid.length > 0, done: laid.length, skipped,
      text: `pave ${where} ${id}: ${laid.length}/${inside.length + outside.length} cells paved${fresh < laid.length ? ` (${laid.length - fresh} already were)` : ''}${skippedText(skipped)}`,
    });
  }


  /** What lies where a route stopped, so the refusal names what to move or go round. */
  const stopAt = (content: string, stepped = false): string => {
    const m = /It stopped at \((\d+),(\d+)\)/.exec(content);
    if (!m) return '';
    const a = at(Number(m[1]), Number(m[2]));
    // Paving and bare ground stop no route: where the ground steps between the ends, the step is what it could not climb.
    if (stepped && a.fixed === null && a.object === null && a.water === null && a.edge === null) return '';
    const what = typeof a.fixed === 'string' ? `the ${a.fixed} stands, which nothing is laid on,` : typeof a.object === 'string' ? `${a.object} stands` : a.water !== null ? 'water lies' : typeof a.edge === 'string' ? `the ground ${a.edge === 'step' ? 'steps' : 'meets water'}`
      : a.paving !== null ? `paving (${String(a.paving)}) lies` : `bare ground on level ${String(a.level)} lies`;
    return ` There ${what}: end the route before it, go round it by a third cell, or pave() the cells yourself where both ends are on one level.`;
  };
  /** How far a route may leave the rectangle between its two ends before it is taken back, in cells, where that rectangle is short. */
  const ROUTE_STRAY = 6;
  /** How far beyond the strip between a route's ends a step that crosses it is followed, in cells. */
  const STEP_REACH = 8;
  /** Where the ground steps between two cells, for a route that laid nothing. */
  const stepsBetween = (a: Cell, b: Cell): string => {
    // Each step is read whole, beyond the strip between the ends, so its length and what bars a stair on it are the step's own.
    const strip = span(a, b).grow(1);
    const found = ledges(strip.grow(STEP_REACH)).filter((l) => l.rect.intersect(strip) !== null);
    if (found.length === 0) return '';
    // What bars a stair on the first steps that have none, read where the line between the ends meets each.
    let read = 0;
    const barred = (l: Ledge): string => {
      if (l.stairs.length > 0 || !climbed(l.drop) || read >= 2) return '';
      const made = getAllItems().find((i) => isRamp(i) && rampDropLayers(i) === l.drop);
      const upright = l.down === 'east' || l.down === 'west';
      const [from, to] = upright ? [l.rect.y1, l.rect.y2] : [l.rect.x1, l.rect.x2];
      const bars = made ? stairBars(l, Math.min(Math.max(upright ? (a.y + b.y) / 2 : (a.x + b.x) / 2, from), to), made) : null;
      if (!bars) return '';
      read++;
      return ` (${bars})`;
    };
    return ` Between its ends the ground steps: ${found.slice(0, 4).map((l) => `${l.text}${barred(l)}`).join('; ')}${found.length > 4 ? `; and ${found.length - 4} more` : ''}.`
      + (found.every((l) => !climbed(l.drop)) ? ' Raise a landing one level up against such a step, three cells deep, and set a stair() on each step it leaves.'
        : ' stair(ledge) sets a stair on a step and gives the foot and head to route to.');
  };
  /** `own` is a route the script asked for itself, held to the ground between its ends; a piece's routes are the piece's to place. */
  async function routeOnce(from: unknown, to: unknown, id?: string | RouteOptions, opts: RouteOptions = {}, own = false): Promise<Outcome> {
    const a = pointOf(from, 'route from'), b = pointOf(to, 'route to');
    const options = typeof id === 'object' && id !== null ? id : opts;
    const material = typeof id === 'string' ? id : deps.shortlist?.paving[0];
    const executor = deps.getExecutor();
    // What the call leaves is told by its own entries: the user may edit while its question waits.
    const before = executor.getUndoEntries();
    const result = await invoke('lay_route', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...(material ? { catalogId: material } : {}), ...(options.width ? { width: options.width } : {}) }, true);
    const call = journal[journal.length - 1]!;
    if (call.landed && own) {
      // A way found far round, by stairs or bridges elsewhere on the map, is not the path that was asked for.
      const straight = span(a, b);
      const reach = options.within !== undefined && options.within !== null ? boundsFor(options.within, 'route(from, to, {within})')
        : straight.grow(Math.max(ROUTE_STRAY, Math.ceil(Math.max(straight.w, straight.h) / 2)));
      const mine = ownStep(deps);
      const laid = leftSince(executor, before, mine);
      const ids = new Set(laid.flatMap((entry) => entry.objectOps?.added ?? []).map((o) => o.id));
      const added = [...state().objects.values()].filter((o) => ids.has(o.id)).map((o) => ({ x: Math.floor(o.position.x), y: Math.floor(o.position.y) }));
      const went = boundsOf(added);
      if (went && added.some((c) => !reach.contains(c.x, c.y))) {
        if (takeBackEntries(executor, laid, mine) > 0) {
          return new Outcome({
            ok: true, done: call.objects, went,
            text: `route ${pt(a)} to ${pt(b)}: laid far round, over ${went.toString()}, and it stays: ${executor.heldOpen() ? 'the user is editing the map just now' : 'the map or the selection was changed by hand since, above it'}, `
              + 'so it was not taken back. Look at the map before you continue.',
          });
        }
        call.landed = false; call.cells = 0; call.objects = 0;
        const crossings = /, with (.*?)(?:; it narrows|\.(?: Its paving|$))/.exec(result.content)?.[1];
        return new Outcome({
          ok: false, done: 0, went,
          text: `route ${pt(a)} to ${pt(b)}: nothing laid. The only way found goes far round, over ${went.toString()}${crossings ? ` by ${crossings}` : ''}, and was taken back.`
            + `${stepsBetween(a, b)} Route to a nearer point, or pass {within: r} where a way that far round is wanted.`,
        });
      }
    }
    // A route that changed nothing for want of a stair says so: the step between its ends, and what bars a stair on it.
    const steps = call.landed || /outside the region/.test(result.content) ? '' : stepsBetween(a, b);
    const reason = call.landed ? '' : shortReason(result.content);
    return new Outcome({
      ok: call.landed, done: call.landed ? call.objects : 0,
      text: call.landed ? `route ${pt(a)} to ${pt(b)}: ${result.content.replace(/^Laid the route from \(\d+,\d+\) to \(\d+,\d+\): /, '')}`
        : `route ${pt(a)} to ${pt(b)}: nothing laid. ${steps === '' ? reason : reason.replace(/: the water may be too wide[^.]*\./, '.')}${stopAt(result.content, steps !== '')}${steps}`,
    });
  }

  /** How many steps between a route's ends take a stair from the kit before the route is laid again. */
  const ROUTE_STAIRS = 3;
  /**
   * A path between two points. The stair a way needs is part of the way: where nothing is laid and a step between the ends
   * has no stair, one is set on each such step where it fits, nearest the line of the route, and the route is laid once more.
   */
  async function route(from: unknown, to: unknown, id?: string | RouteOptions, opts: RouteOptions = {}, own = false): Promise<Outcome> {
    const first = await routeOnce(from, to, id, opts, own);
    // A route held to ground the script named stays as that ground allows.
    const held = (typeof id === 'object' && id !== null ? id : opts).within;
    if (first.ok || (held !== undefined && held !== null)) return first;
    const a = pointOf(from, 'route from'), b = pointOf(to, 'route to');
    const [la, lb] = [at(a).level, at(b).level];
    if (typeof la !== 'number' || typeof lb !== 'number' || la === lb) return first;
    const strip = span(a, b).grow(1), mid = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
    const far = (l: Ledge): number => Math.max(l.rect.x1 - mid.x, mid.x - l.rect.x2, 0) + Math.max(l.rect.y1 - mid.y, mid.y - l.rect.y2, 0);
    // One step for each pair of levels between the two ends, the one nearest the line; a pair that has its stair is left alone.
    const steps = new Map<string, Ledge>();
    for (const l of ledges(strip.grow(STEP_REACH)).filter((l) => l.rect.intersect(strip) !== null && l.low >= Math.min(la, lb) && l.high <= Math.max(la, lb))) {
      const key = `${l.high}:${l.low}`, known = steps.get(key);
      if (!known || (known.stairs.length === 0 && (l.stairs.length > 0 || far(l) < far(known)))) steps.set(key, l);
    }
    const bare = [...steps.values()].filter((l) => l.stairs.length === 0 && climbed(l.drop));
    if (bare.length === 0 || bare.length > ROUTE_STAIRS) return first;
    const set: Outcome[] = [];
    for (const l of bare) {
      const made = await stair(l, { near: mid });
      if (made.ok) set.push(made);
    }
    if (set.length === 0) return first;
    const again = await routeOnce(from, to, id, opts, own);
    const ends = (s: Outcome): string => (s.foot instanceof Rect && s.head instanceof Rect ? ` (foot ${s.foot.toString()}, head ${s.head.toString()})` : '');
    const said = set.map((s) => `${pt(s.at as Cell)}${ends(s)}`).join(', ');
    const count = set.length === 1 ? 'a stair' : `${set.length} stairs`;
    if (again.ok) return again.with({ text: `${again.text} The ground between its ends stepped with no stair, so ${count} was set first, at ${said}.` });
    return first.with({
      text: `route ${pt(a)} to ${pt(b)}: no path laid, and ${count} now stand${set.length === 1 ? 's' : ''} on the ground that stepped between its ends, at ${said}. `
        + `${again.text.replace(/^route [^:]*: nothing laid\. /, '').replace(/ ?Nothing was (?:changed|applied)\./g, '')}`,
    });
  }

  /** The most things one scatter_objects call places. */
  const SCATTER_MAX = 200;

  async function plant(first: unknown, second: string, opts: { pattern?: string; every?: number; offset?: number } = {}): Promise<Outcome> {
    const [target, given] = idLast(first, second);
    const id = given as string;
    const where = boundsOf(cellsIn(target))?.toString() ?? 'no cells';
    if (!getOfferedItem(id)) return new Outcome({ ok: false, text: `plant ${where}: ${unknownId(id)}` });
    const rect = target instanceof Rect ? target : null;
    const pattern = rect ? opts.pattern ?? (opts.every ? 'grid' : 'fill') : 'cells';
    const every = Math.min(6, Math.max(2, opts.every ?? 2));
    let wanted: Cell[];
    if (!rect) wanted = cellsIn(target);
    else if (pattern === 'grid') wanted = rect.cells({ every });
    else if (pattern === 'border') wanted = rect.ring(1);
    else if (pattern === 'checker') wanted = rect.cells().filter((c) => (c.x - rect.x1 + c.y - rect.y1) % 2 === (opts.offset ?? 0));
    else if (pattern === 'fill') wanted = rect.cells();
    else throw new Error(`plant pattern must be fill, grid, border or checker, got ${pattern}`);
    const refused = wildNo(id, wanted);
    if (refused) return new Outcome({ ok: false, text: `plant ${where}: ${refused}` });
    const within = inRegion(wanted);
    const off = offLandings(within.inside);
    const inside = off.free, outside = [...within.outside, ...off.held];
    const standing = (c: Cell): boolean => at(c).object === id;
    const before = new Set(inside.filter(standing).map((c) => cellKey(c.x, c.y)));
    let reason = 'refused by a placement rule';
    if (inside.length > 0) {
      const whole = rect !== null && outside.length === 0 && inside.length <= SCATTER_MAX;
      const b = boundsOf(inside)!;
      const result = whole
        ? await invoke('scatter_objects', {
          catalogIds: [id], count: inside.length, x1: rect.x1, y1: rect.y1, x2: rect.x2, y2: rect.y2, pattern,
          ...(pattern === 'grid' ? { step: every } : {}), ...(pattern === 'checker' ? { offset: opts.offset ?? 0 } : {}),
        }, true)
        // A cell list, or more than one scatter holds, is drawn: one mark per cell, the rest left as it is.
        : await invoke('draw_area', {
          reads_as: `${id} on ${inside.length} cells by rule ${pattern}`, x: b.x1, y: b.y1, x2: b.x2, y2: b.y2, legend: [`T=${id}`],
          rows: drawnRows(b, inside),
        }, true);
      const rule = shortReason(result.content);
      if (rule.startsWith('[V-') || result.isError) reason = rule;
    }
    const [grown, bare] = split(inside, (c) => standing(c) && !before.has(cellKey(c.x, c.y)));
    const skipped = [
      ...outside,
      ...bare.map((c) => ({ ...c, why: before.has(cellKey(c.x, c.y)) ? 'already there' : whyNot(c, reason, id) })),
    ];
    const rule = pattern === 'grid' ? `grid every ${every}` : pattern;
    return new Outcome({
      ok: grown.length > 0, done: grown.length, skipped, cells: grown,
      text: `plant ${where} ${id} ${rule}: ${grown.length}/${inside.length + outside.length} placed${skippedText(skipped)}`,
    });
  }

  /** The rows of a drawing that marks `cells` with T inside `b` and leaves every other cell. */
  function drawnRows(b: Rect, cells: readonly Cell[]): string[] {
    const marked = new Set(cells.map((c) => cellKey(c.x, c.y)));
    const rows: string[] = [];
    for (let y = b.y1; y <= b.y2; y++) {
      let row = '';
      for (let x = b.x1; x <= b.x2; x++) row += marked.has(cellKey(x, y)) ? 'T' : '.';
      rows.push(row);
    }
    return rows;
  }
  async function put(id: string, a: number | Cell, b?: number | PutOptions, c: PutOptions = {}): Promise<Outcome> {
    if (a === undefined || a === null) return new Outcome({ ok: false, text: `put ${id}: no cell given, nothing placed` });
    const asked = typeof a === 'number' ? { x: a, y: b as number } : { x: a.x, y: a.y };
    const opts = (typeof a === 'number' ? c : (b as typeof c | undefined)) ?? {};
    const item = getOfferedItem(id);
    if (!item) return new Outcome({ ok: false, text: `put ${id} at ${pt(asked)}: ${unknownId(id)}` });
    const refused = wildNo(id, [asked]);
    if (refused) return new Outcome({ ok: false, text: `put ${id} at ${pt(asked)}: ${refused}` });
    // A thing that stands on half cells keeps the half it was asked for; every other lands on a whole cell.
    const snap = (v: number): number => (hasHalfStep(item) ? Math.round(v * 2) / 2 : Math.round(v));
    const cell = { x: snap(asked.x), y: snap(asked.y) };
    const rot = turnFor(id, cell, opts.toward) ?? opts.rot ?? opts.rotation ?? 0;
    const frontless = opts.toward !== undefined && opts.toward !== null && !hasFront(getOfferedItem(id));
    if (!isRamp(item) && !isCrossing(item) && !isCoatingItem(item)) {
      const held = landingUnder(footprint(id, cell.x, cell.y, rot as Rotation));
      if (held) return new Outcome({ ok: false, landing: held.rect, ledge: held.ledge, text: `put ${id} at ${pt(cell)}: not placed. ${held.why}` });
    }
    let result = await invoke('place_object', { catalogId: id, x: cell.x, y: cell.y, rotation: rot }, true);
    const placedIn = (content: string): RegExpExecArray | null => /^Placed (\S+): (\S+) at \(([\d.-]+),([\d.-]+)\) rot=(\d+) elev=(\d+)([^(]*)/.exec(content);
    // Turned to face what was named, its footprint may no longer stand where the unturned one would: the nearest cell where it does, two away at most, keeps the facing.
    if ((!placedIn(result.content) || result.isError) && rot !== 0 && opts.toward !== undefined && opts.toward !== null) {
      const whole = { x: Math.floor(cell.x), y: Math.floor(cell.y) };
      const near = fits(id, new Rect(whole.x - 2, whole.y - 2, whole.x + 2, whole.y + 2), { rot })
        .sort((p, q) => Math.abs(p.x - whole.x) + Math.abs(p.y - whole.y) - Math.abs(q.x - whole.x) - Math.abs(q.y - whole.y))[0];
      if (near) result = await invoke('place_object', { catalogId: id, x: near.x, y: near.y, rotation: rot }, true);
    }
    const placed = placedIn(result.content);
    if (!placed || result.isError) {
      const near = [.../Nearest (?:legal|LEGAL) anchors[^:]*: ([^.\n]*)/.exec(result.content)?.[1]?.matchAll(/\((\d+),(\d+)\)/g) ?? []].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
      const blocker = /In the way:\n\S+: (\S+) at (\([\d.,-]+\))/.exec(result.content);
      return new Outcome({
        ok: false, near,
        text: `put ${id} at ${pt(cell)}: refused. ${shortReason(result.content)}${blocker ? `; in the way: ${blocker[1]} at ${blocker[2]}` : ''}`
          + `${near.length > 0 ? `; nearest legal anchors: ${near.map(pt).join(' ')}` : ''}`,
      });
    }
    const landedAt = { x: Number(placed[3]), y: Number(placed[4]) }, landedRot = Number(placed[5]);
    const moved = landedAt.x !== cell.x || landedAt.y !== cell.y || landedRot !== rot;
    const door = /door=\((\d+),(\d+)\) faces (\w+), path ends at \((\d+),(\d+)\)/.exec(result.content);
    const way = door ? (footprint(id, landedAt.x, landedAt.y, landedRot as Rotation) as Rect & { way?: Rect }).way : undefined;
    const cleared = /Cleared \d+ road tile\(s\)[^.]*\./.exec(result.content)?.[0];
    // A stair stands on the step it climbs, not where its foot was asked: its line gives the cells a path ends on.
    const ends = isRamp(item) ? stairEnds(landedAt) : null;
    if (isRamp(item) || isCrossing(item)) forgetLandings();
    return new Outcome({
      ok: true, done: 1, id: placed[1], at: landedAt, rot: landedRot, level: Number(placed[6]), moved,
      ...(ends ? { foot: ends.foot, head: ends.head } : {}),
      ...(hasFront(getCatalogItem(id)) ? { faces: ROTATION_FACING[landedRot as Rotation] } : {}),
      ...(door ? { door: { x: Number(door[1]), y: Number(door[2]) }, front: { x: Number(door[4]), y: Number(door[5]) }, way } : {}),
      text: `put ${id} at ${pt(landedAt)}${facingNote(id, landedRot as Rotation)} on level ${placed[6]}${frontless ? ' (it has no front, so it was not turned)' : ''}`
        + `${moved ? ` (moved from the asked ${pt(cell)}${landedRot !== rot ? ` rot ${rot}` : ''})` : ''}`
        + `${door && way ? `, facing ${door[3]}; ${doorLine(SIDE_WORDS[door[3]!]!, way)}` : ''}`
        + `${ends ? `; it stands on the step itself, its foot ${ends.foot.toString()} on level ${ends.low} and its head ${ends.head.toString()} on level ${ends.high}` : ''}`
        + `${cleared ? `. ${cleared}` : ''}`,
    });
  }

  /** Turns a thing that stands, named by its cell or by the result that placed it, to face what `toward` names. */
  async function face(what: unknown, toward: unknown): Promise<Outcome> {
    const cell = what instanceof Outcome && isCell(what.at) ? what.at : isCell(what) ? what : null;
    if (!cell) return new Outcome({ ok: false, text: 'face: name the thing by its cell or by the result of the put that placed it' });
    const here = at(cell);
    const obj = typeof here.objectId === 'string' ? state().objects.get(here.objectId) : undefined;
    if (!obj) return new Outcome({ ok: false, text: `face ${pt(cell)}: nothing stands there` });
    const item = getCatalogItem(obj.catalogId);
    if (!hasFront(item)) return new Outcome({ ok: false, text: `face ${obj.catalogId} at ${pt(cell)}: it has no front, so there is nothing to turn` });
    const { w, h } = getPlacedObjectSize(obj);
    const from = new Rect(Math.floor(obj.position.x), Math.floor(obj.position.y), Math.ceil(obj.position.x + w) - 1, Math.ceil(obj.position.y + h) - 1);
    const to = lookedAt(toward, from);
    if (!to) return new Outcome({ ok: false, text: `face ${obj.catalogId} at ${pt(cell)}: say what it should face: a side, a cell, a Rect or a piece` });
    const rot = turnToward(from, to);
    if (rot === obj.rotation) return new Outcome({ ok: true, done: 0, at: obj.position, rot, faces: ROTATION_FACING[rot], text: `face ${obj.catalogId} at ${pt(obj.position)}: already facing ${ROTATION_FACING[rot]}` });
    const result = await invoke('rotate_object', { objectId: obj.id, rotation: rot }, true);
    if (result.isError) return new Outcome({ ok: false, text: `face ${obj.catalogId} at ${pt(obj.position)}: it stays facing ${ROTATION_FACING[obj.rotation]}. ${shortReason(result.content)}` });
    return new Outcome({ ok: true, done: 1, id: obj.id, at: obj.position, rot, faces: ROTATION_FACING[rot], text: `face ${obj.catalogId} at ${pt(obj.position)}: now facing ${ROTATION_FACING[rot]}` });
  }

  async function set(kind: string, target: unknown, opts: { facing?: string; theme?: string; series?: string } = {}): Promise<Outcome> {
    const r = rectOf(target, 'set(kind, r)');
    const facing = SIDE_WORDS[String(opts.facing ?? 'south').toLowerCase()] ?? 'south';
    const held = landingUnder(r);
    if (held) return new Outcome({ ok: false, landing: held.rect, ledge: held.ledge, text: `set ${kind} ${r.toString()}: nothing placed. ${held.why}` });
    const result = await invoke('place_set', {
      kind, x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2, facing, theme: opts.theme ?? 'garden', ...(opts.series ? { series: opts.series } : {}),
    }, true);
    const landed = journal[journal.length - 1]!.landed;
    const body = result.content.split('\n');
    const pieces = body.filter((line) => /^\d+ \S+ \S+ at /.test(line)).map((line) => line.replace(/^(\d+) (\S+) (\S+) at /, '$1 $3 at '));
    if (landed) session.groups = { ...(session.groups ?? {}), [`set ${r.toString()}`]: kind };
    return new Outcome({
      ok: landed, done: landed ? journal[journal.length - 1]!.objects : 0,
      text: landed ? `set ${kind} in ${r.toString()}: ${body[0]!.replace(/^Laid the \S+ set /, '')}${pieces.length > 0 ? ` ${pieces.join('; ')}` : ''}`
        : `set ${kind} in ${r.toString()}: nothing laid. ${shortReason(result.content)}`,
    });
  }

  async function remove(target: unknown, opts: { kind?: string | string[] } = {}): Promise<Outcome> {
    const kinds = opts.kind === undefined ? [] : [opts.kind].flat();
    const categories = kinds.filter((k) => REMOVE_KINDS.includes(k)), ids = kinds.filter((k) => !REMOVE_KINDS.includes(k));
    // The tool narrows by both lists at once, so a mixed list would match nothing.
    if (categories.length > 0 && ids.length > 0) return new Outcome({ ok: false, text: `remove: kind names kinds (${categories.join(', ')}) and item ids (${ids.join(', ')}) together; remove each in a call of its own` });
    let args: Record<string, unknown>, where: string;
    let whole = false;
    const named = typeof target === 'string' ? [target] : Array.isArray(target) && target.every((t) => typeof t === 'string') ? target as string[] : null;
    if (named) { args = { ids: named }; where = `${named.length} object(s)`; }
    else {
      const r = rectOf(target, 'remove(r)');
      const cut = region.intersect(r);
      if (!cut) return new Outcome({ ok: false, text: `remove ${r.toString()}: outside the selection` });
      // Paving stays unless it is asked for by kind, so clearing the things of a place keeps its floor;
      // a removal of everything across the whole selection is a clearing, and takes the paving with it.
      whole = kinds.length === 0 && cut.x1 === region.x1 && cut.y1 === region.y1 && cut.x2 === region.x2 && cut.y2 === region.y2;
      args = {
        x1: cut.x1, y1: cut.y1, x2: cut.x2, y2: cut.y2,
        ...(categories.length > 0 ? { categories } : ids.length > 0 || whole ? {} : { categories: THING_KINDS }),
        ...(ids.length > 0 ? { catalogIds: ids } : {}),
      };
      where = cut.toString();
    }
    const result = await invoke('remove_object', args, true);
    const count = journal[journal.length - 1]!.objects;
    const kept = named || kinds.length > 0 ? '' : whole ? ' (the whole selection, paving included)' : ` (paving kept; remove(r, {kind: "${PAVING_KINDS[0]}"}) takes it)`;
    return new Outcome({
      ok: !result.isError && count > 0, done: count,
      text: result.isError ? `remove ${where}: nothing removed. ${shortReason(result.content)}` : `remove ${where}: ${result.content.split('\n')[0]}${kept}`,
    });
  }

  /** Level ground leaves a stair nothing to join, so a stair that holds cells back goes with the levels it joined. */
  async function flatten(target: unknown): Promise<Outcome> {
    const first = await terrain('flatten', 'erase', target, 0);
    const stairs = new Set<string>();
    for (const c of first.skipped) {
      if (!region.contains(c.x, c.y)) continue;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (const e of getObjectIndex(state()).byCell.get(cellKey(c.x + dx, c.y + dy)) ?? []) {
          const made = getOfferedItem(e.obj.catalogId);
          if (made && isRamp(made)) stairs.add(e.obj.id);
        }
      }
    }
    if (stairs.size === 0) return first;
    const taken = await remove([...stairs]);
    if (!taken.ok) return first;
    const again = await terrain('flatten', 'erase', target, 0);
    return new Outcome({ ok: again.ok, done: again.done, skipped: again.skipped, text: `${again.line}; ${stairs.size} stair(s) between the levels went with them`, ...(again.rect ? { rect: again.rect, top: again.rect } : {}) });
  }

  const WILD_MOST = 12;
  /** Why wild planting is declined at these cells, or null: it goes only on ground the script named wild, and little of it. */
  const wildNo = (id: string, cells: Cell[]): string | null => {
    if (!isWildPlanting(id) || cells.length === 0) return null;
    const named = session.wild ?? [];
    const off = cells.filter((c) => !named.some(([x1, y1, x2, y2]) => c.x >= x1 && c.x <= x2 && c.y >= y1 && c.y <= y2)).length;
    const instead = [palette.flowers[0], palette.trees[0]].filter(Boolean).join(' or ') || 'flowers or a shrub';
    if (off > 0) {
      return `declined. ${id} is wild planting and ${off === cells.length ? 'this ground is' : `${off} of these cells are`} not named wild: plant ${instead} here.`
        + ' Only where the order asks for untended ground does wild(r) name that ground first';
    }
    const have = session.wildCount ?? 0;
    if (have + cells.length > WILD_MOST) {
      return `declined. A place takes ${WILD_MOST} wild plants in all and ${have} are set: two or three together read as wild, more reads as neglect`;
    }
    session.wildCount = have + cells.length;
    return null;
  };
  /** Names ground the order wants untended, a tenth of the selection at most. */
  const wild = (target: unknown): Outcome => {
    const r = rectOf(target, 'wild(r)');
    const area = (session.wild ?? []).reduce((n, [x1, y1, x2, y2]) => n + (x2 - x1 + 1) * (y2 - y1 + 1), 0) + r.area;
    if (area > region.area / 10) {
      return new Outcome({ ok: false, text: `wild ${r.toString()}: declined. Wild ground is a tenth of the selection at most, ${Math.floor(region.area / 10)} cells; name a smaller corner` });
    }
    session.wild = [...(session.wild ?? []), [r.x1, r.y1, r.x2, r.y2]];
    return new Outcome({ ok: true, text: `wild ${r.toString()}: named wild ground; weeds, reeds and scrub may be planted here, ${WILD_MOST} plants in all` });
  };

  /** A stair on a step of the ground: on the step's middle, or nearest the cell named, where one fits, and else at the nearest place one does. */
  async function stair(where: unknown, opts: { id?: string; near?: Cell } = {}): Promise<Outcome> {
    let ledge: Ledge | undefined, asked: Cell | undefined;
    if (isLedge(where)) ledge = where;
    else {
      asked = pointOf(where, 'stair(where)');
      const gap = (l: Ledge): number => Math.max(l.rect.x1 - asked!.x, asked!.x - l.rect.x2, 0) + Math.max(l.rect.y1 - asked!.y, asked!.y - l.rect.y2, 0);
      ledge = ledges(new Rect(Math.floor(asked.x) - 3, Math.floor(asked.y) - 3, Math.ceil(asked.x) + 3, Math.ceil(asked.y) + 3))
        .filter((l) => l.stairs.length === 0).sort((p, q) => gap(p) - gap(q) || q.length - p.length)[0];
      if (!ledge) return new Outcome({ ok: false, text: `stair at ${pt(asked)}: the ground does not step within three cells of it, or the step there has its stair; ledges(r) lists where it steps` });
    }
    const L = ledge;
    if (!climbed(L.drop)) {
      return new Outcome({ ok: false, text: `stair: nothing placed. The ground steps ${L.drop} levels at once there (${L.text}): raise a landing at level ${L.low + 1} against it, three cells deep, and set a stair on each step` });
    }
    const upright = L.down === 'east' || L.down === 'west';
    const along = (c: Cell): number => (upright ? c.y : c.x);
    // A stair set for a route lies nearest the route's line, where the script named the step itself it lies on the step's middle.
    const aim = asked ?? opts.near;
    const want = aim ? Math.min(Math.max(along(aim), along({ x: L.rect.x1, y: L.rect.y1 })), along({ x: L.rect.x2, y: L.rect.y2 })) : along(L.mid);
    const [lo, hi] = [Math.floor(want) - 4, Math.ceil(want) + 4];
    const box = upright ? new Rect(L.rect.x1 - 1, lo, L.rect.x1 + 1, hi) : new Rect(lo, L.rect.y1 - 1, hi, L.rect.y1 + 1);
    const fit = (await sites('ramp', box)).filter((f) => new RegExp(`elev ${L.high} -> elev ${L.low}\\b`).test(f.text));
    if (fit.length === 0) {
      const named = opts.id ? getOfferedItem(opts.id) : undefined;
      const made = named && isRamp(named) ? named : getAllItems().find((i) => isRamp(i) && rampDropLayers(i) === L.drop);
      const bars = made ? stairBars(L, want, made) : null;
      return new Outcome({
        ok: false,
        text: `stair: nothing placed on the step from ${L.text}. ${bars ?? `No stair fits near ${asked ? pt(asked) : 'its middle'} now: something stands on the step, at its foot or at its head, or the ground beside it is not level`}`,
      });
    }
    const id = opts.id ?? /\) ?([\w-]+):/.exec(fit[0]!.text)?.[1];
    const item = id ? getOfferedItem(id) : undefined;
    if (!id || !item || !isRamp(item)) return new Outcome({ ok: false, text: `stair: ${id ?? 'that'} is not a stair; leave the id out and the kit takes the one that climbs this step` });
    // The stair's own middle on the wanted cell first (a half cell where its width asks one), then the legal anchors from the nearest out.
    const across = Math.min(item.width, item.height);
    const centred = Math.round((want - (across - 1) / 2) * 2) / 2;
    const line = upright ? fit[0]!.x : fit[0]!.y;
    const tries: Cell[] = [upright ? { x: line, y: centred } : { x: centred, y: line },
      ...[...fit].sort((p, q) => Math.abs(along(p) + (across - 1) / 2 - want) - Math.abs(along(q) + (across - 1) / 2 - want)).slice(0, 3)];
    let made: Outcome | undefined;
    for (const c of tries) {
      made = await put(id, c.x, c.y);
      if (made.ok) break;
    }
    if (!made?.ok) return new Outcome({ ok: false, text: `stair: nothing placed on the step from ${L.text}. ${made?.line ?? ''}` });
    const landed = made.at as Cell;
    const ends = stairEnds(landed);
    if (!ends) return made.with({ text: `stair: ${made.line}; its foot and head could not be read, so look at the ground about it before a path is laid to it` });
    const { rect, foot, head } = ends;
    const onto = at(head.x1, head.y1).fixed;
    const [w, h] = [rect.w, rect.h];
    const off = Math.abs((upright ? rect.y1 + (h - 1) / 2 : rect.x1 + (w - 1) / 2) - want);
    return new Outcome({
      ok: true, done: 1, id: made.id, at: landed, rect, foot, head, ledge: L, off,
      text: `stair ${id} at ${pt(landed)} on the step from level ${L.high} down to ${L.low} going ${L.down}, `
        + `${off === 0 ? (asked ? 'in line with the cell asked' : opts.near ? 'on the line of the route' : 'on the middle of the step')
          : `${off} cell${off === 1 ? '' : 's'} from ${asked ? 'the cell asked' : opts.near ? 'the line of the route' : 'the middle of the step'}, the nearest place one fits`}; `
        + `its foot is ${foot.toString()} on level ${L.low} and its head ${head.toString()} on level ${L.high}, `
        + `${typeof onto === 'string' ? `on the ${onto}, which it leads onto: a path ends on its foot` : 'and a path ends on each'}`,
    });
  }

  return { terrain, pool, fall, pave, route, plant, put, face, set, remove, flatten, wild, stair };
}

export type Writes = ReturnType<typeof createWrites>;
