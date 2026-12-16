/** The kit's writes of ground: raised and levelled terrain, pools and falls, each cut to the selection and kept off the room a stair needs. */
import { cellKey } from '../../../../core/grid/rect';
import { groundUnder } from '../../reading/serialize';
import { terrainRectUnder } from '../../cells';
import { groundLevels } from '../../../../view/map2d/capture/ground-levels';
import { Rect, boundsOf, isFullRect, type Cell } from '../kit';
import { Outcome, amended, shortReason, skippedText, type Skipped } from '../outcome';
import { SIDES, SIDE_WORDS, pt, split, unique } from '../sides';
import type { KitContext } from '../context';
import type { Reading } from './reading';

/** The ground writes of one run, with the cut to the selection every write shares. */
export function createGroundWrites(ctx: KitContext, reading: Reading) {
  const { guard, state, cellsIn, invoke, journal, session, framed, rectOf, region } = ctx;
  const { offLandings, whyNot, landings, landingUnder } = reading;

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

  return { inRegion, terrain, pool, fall };
}

export type GroundWrites = ReturnType<typeof createGroundWrites>;
