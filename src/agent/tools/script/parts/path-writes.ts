/** The kit's writes of paths: paving laid on the cells named, and a route between two points with the stairs its steps need. */
import { cellKey } from '../../../../core/grid/rect';
import { isRamp, rampDropLayers } from '../../../../core/model/catalog/traits';
import { getAllItems, getPavingMaterials } from '../../../../state/catalog/catalog';
import { leftSince, ownStep, takeBackEntries } from '../../stroke';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome, shortReason, skippedText } from '../outcome';
import { pt, split } from '../sides';
import type { KitContext } from '../context';
import type { Items } from './items';
import type { Reading } from './reading';
import type { Ledge } from './relief';
import type { GroundWrites } from './ground-writes';
import { idLast, type ThingWrites } from './thing-writes';

export interface RouteOptions { width?: number; within?: unknown }

/** The path writes of one run; a route sets the stairs its steps need through `things`. */
export function createPathWrites(ctx: KitContext, items: Items, reading: Reading, ground: GroundWrites, things: ThingWrites) {
  const { state, cellsIn, invoke, journal, span, pointOf, deps, boundsFor } = ctx;
  const { mainPaving, find } = items;
  const { whyNot, at, ledges, climbed, stairBars } = reading;
  const { inRegion } = ground;
  const { stair } = things;

  /** The longest list one build_road call lays. */
  const ROAD_CHUNK = 400;

  async function pave(first: unknown, second?: string): Promise<Outcome> {
    const [target, given] = idLast(first, second);
    const id = given ?? mainPaving();
    const roads = getPavingMaterials().map((m) => m.id);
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

  return { pave, route };
}
