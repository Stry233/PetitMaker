/** The kit's writes of things: planting, single items, furniture sets and stairs, turning and removal, and the bound on wild planting. */
import type { Rotation } from '../../../../core/model/types';
import { cellKey } from '../../../../core/grid/rect';
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { isCoatingItem, isCrossing, isRamp, rampDropLayers } from '../../../../core/model/catalog/traits';
import { CATEGORIES, ItemCategory } from '../../../../config/catalog/categories';
import { getAllItems, getCatalogItem, getOfferedItem, isWildPlanting } from '../../../../state/catalog/catalog';
import { getPlacedObjectSize, hasHalfStep } from '../../../../state/objects/object-geometry';
import { hasFront } from '../../reading/serialize';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome, shortReason, skippedText } from '../outcome';
import { SIDE_WORDS, isCell, pt, split, turnToward } from '../sides';
import type { KitContext } from '../context';
import type { Items } from './items';
import type { Reading } from './reading';
import type { Ledge } from './relief';
import type { GroundWrites } from './ground-writes';

/** The kinds of thing `remove` takes by name, the game's categories; an item id names one item. */
export const REMOVE_KINDS: readonly string[] = Object.values(ItemCategory);
/** The kinds laid as ground cover rather than placed item by item: what a removal that names no kind leaves down. */
const PAVING_KINDS: readonly string[] = CATEGORIES.filter((category) => !category.placement).map((category) => category.id);
const THING_KINDS: readonly string[] = REMOVE_KINDS.filter((kind) => !PAVING_KINDS.includes(kind));
/** What `remove` does with the paving, in the words its help and the script instructions share. */
export const REMOVE_PAVING_RULE = `paving stays unless kind is ${PAVING_KINDS.map((kind) => `'${kind}'`).join(' or ')} or r covers the whole selection with no kind named, which clears it`;

interface PutOptions { rot?: Rotation; rotation?: Rotation; toward?: unknown }

/** A script that writes the id before the place means the same thing. */
export const idLast = (target: unknown, id: unknown): [unknown, string | undefined] =>
  (typeof target === 'string' && id !== undefined && typeof id !== 'string' && !(Array.isArray(id) && id.every((k) => typeof k === 'string')) ? [id, target] : [target, id as string | undefined]);

/** The thing writes of one run. */
export function createThingWrites(ctx: KitContext, items: Items, reading: Reading, ground: GroundWrites) {
  const { state, cellsIn, invoke, journal, session, rectOf, region, pointOf } = ctx;
  const { unknownId, turnFor, footprint, fits, facingNote, doorLine, lookedAt, palette } = items;
  const { offLandings, whyNot, landingUnder, at, ledges, climbed, stairBars, stairEnds, forgetLandings, isLedge, sites } = reading;
  const { inRegion } = ground;

  /** The most things one scatter_objects call places. */
  const SCATTER_MAX = 200;

  interface PlantOptions { pattern?: string; every?: number; offset?: number; bed?: number; one?: boolean }
  /** The most kinds one planting lays, which is also the marks its drawing has for them. */
  const KIND_MARKS = 'ABCDEFGHJKLM';
  /** The lines a planting of the job's own kinds runs to before it is laid in several of them: rows of a lattice, rows of a filled bed. */
  const ONE_KIND_LINES: Readonly<Record<string, number>> = { grid: 3, fill: 4 };

  /** The cells a planting rule names in `target`. */
  function plantCells(target: unknown, pattern: string, every: number, offset: number): Cell[] {
    const rect = target instanceof Rect ? target : null;
    if (!rect) return cellsIn(target);
    if (pattern === 'grid') return rect.cells({ every });
    if (pattern === 'border') return rect.ring(1);
    if (pattern === 'checker') return rect.cells().filter((c) => (c.x - rect.x1 + c.y - rect.y1) % 2 === offset);
    if (pattern === 'fill') return rect.cells();
    throw new Error(`plant pattern must be fill, grid, border or checker, got ${pattern}`);
  }

  /** The job's own kinds a planting of one of them is laid in, that kind first, where it would run to a field of one kind; else null. */
  function ownKinds(id: string, rect: Rect, pattern: string, every: number): string[] | null {
    const list = palette.flowers.includes(id) ? palette.flowers : palette.trees.includes(id) ? palette.trees : null;
    const least = ONE_KIND_LINES[pattern];
    if (!list || list.length < 2 || least === undefined) return null;
    const lines = pattern === 'grid' ? Math.ceil(Math.min(rect.w, rect.h) / every) : Math.min(rect.w, rect.h);
    if (lines < least) return null;
    const at0 = list.indexOf(id);
    return [...list.slice(at0), ...list.slice(0, at0)];
  }

  /** Several kinds over one ground, one kind a row or bed: the rows run the long way of the ground, and each kind takes `bed` of them in turn. */
  async function plantKinds(target: unknown, kinds: readonly string[], opts: PlantOptions, own: boolean): Promise<Outcome> {
    const ids = kinds.slice(0, KIND_MARKS.length);
    const where = boundsOf(cellsIn(target))?.toString() ?? 'no cells';
    const unknown = ids.find((id) => !getOfferedItem(id));
    if (unknown) return new Outcome({ ok: false, text: `plant ${where}: ${unknownId(unknown)}` });
    const rect = target instanceof Rect ? target : null;
    const pattern = rect ? opts.pattern ?? (opts.every ? 'grid' : 'fill') : 'cells';
    const every = Math.min(6, Math.max(2, opts.every ?? 2));
    const wanted = plantCells(target, pattern, every, opts.offset ?? 0);
    const box = boundsOf(wanted);
    if (!box) return new Outcome({ ok: false, text: `plant ${where}: no cells` });
    // A row runs the long way of the ground; a filled bed is two rows deep, a lattice row or a border line stands alone.
    const across = (c: Cell): number => (box.w >= box.h ? c.y : c.x);
    const lines = [...new Set(wanted.map(across))].sort((a, b) => a - b);
    const depth = Math.min(6, Math.max(1, Math.floor(opts.bed ?? (pattern === 'fill' || pattern === 'cells' ? 2 : 1))));
    const kindAt = (c: Cell): string => ids[Math.floor(lines.indexOf(across(c)) / depth) % ids.length]!;
    for (const id of ids) {
      const refused = wildNo(id, wanted.filter((c) => kindAt(c) === id));
      if (refused) return new Outcome({ ok: false, text: `plant ${where}: ${refused}` });
    }
    const within = inRegion(wanted);
    const off = offLandings(within.inside);
    const inside = off.free, outside = [...within.outside, ...off.held];
    const standing = (c: Cell): boolean => at(c).object === kindAt(c);
    const before = new Set(inside.filter(standing).map((c) => cellKey(c.x, c.y)));
    let reason = 'refused by a placement rule';
    if (inside.length > 0) {
      const b = boundsOf(inside)!;
      const mark = new Map(inside.map((c) => [cellKey(c.x, c.y), KIND_MARKS[ids.indexOf(kindAt(c))]!]));
      const rows: string[] = [];
      for (let y = b.y1; y <= b.y2; y++) {
        let row = '';
        for (let x = b.x1; x <= b.x2; x++) row += mark.get(cellKey(x, y)) ?? '.';
        rows.push(row);
      }
      const result = await invoke('draw_area', {
        reads_as: `${ids.length} kinds on ${inside.length} cells, one kind every ${depth === 1 ? 'row' : `${depth} rows`}`, x: b.x1, y: b.y1, x2: b.x2, y2: b.y2,
        legend: ids.map((id, i) => `${KIND_MARKS[i]}=${id}`), rows,
      }, true);
      const rule = shortReason(result.content);
      if (rule.startsWith('[V-') || result.isError) reason = rule;
    }
    const [grown, bare] = split(inside, (c) => standing(c) && !before.has(cellKey(c.x, c.y)));
    const skipped = [
      ...outside,
      ...bare.map((c) => ({ ...c, why: before.has(cellKey(c.x, c.y)) ? 'already there' : whyNot(c, reason, kindAt(c)) })),
    ];
    const rule = pattern === 'grid' ? `grid every ${every}` : pattern;
    const laid = `${ids.length} kinds, one every ${depth === 1 ? 'row' : `${depth} rows`} (${ids.join(', ')})`;
    return new Outcome({
      ok: grown.length > 0, done: grown.length, skipped, cells: grown, kinds: [...ids],
      text: `plant ${where} ${laid} ${rule}: ${grown.length}/${inside.length + outside.length} placed${skippedText(skipped)}`
        + (own ? `. A ground this size takes the job's kinds in turn, so no one kind fills it; {one: true} keeps ${ids[0]} alone where the order names it` : ''),
    });
  }

  async function plant(first: unknown, second: string | readonly string[], opts: PlantOptions = {}): Promise<Outcome> {
    const [target, given] = idLast(first, second) as [unknown, string | readonly string[] | undefined];
    const listed = Array.isArray(given) ? [...new Set(given.filter((k): k is string => typeof k === 'string'))] : null;
    if (listed && listed.length > 1) return plantKinds(target, listed, opts, false);
    const id = (listed ? listed[0] : given) as string;
    const where = boundsOf(cellsIn(target))?.toString() ?? 'no cells';
    if (!getOfferedItem(id)) return new Outcome({ ok: false, text: `plant ${where}: ${unknownId(id)}` });
    const rect = target instanceof Rect ? target : null;
    const pattern = rect ? opts.pattern ?? (opts.every ? 'grid' : 'fill') : 'cells';
    const every = Math.min(6, Math.max(2, opts.every ?? 2));
    const own = rect && opts.one !== true ? ownKinds(id, rect, pattern, every) : null;
    if (own) return plantKinds(rect, own, opts, true);
    const wanted = plantCells(target, pattern, every, opts.offset ?? 0);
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

  return { plant, put, face, set, remove, wild, stair };
}

export type ThingWrites = ReturnType<typeof createThingWrites>;
