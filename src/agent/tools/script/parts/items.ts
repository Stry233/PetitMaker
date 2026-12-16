/**
 * The catalogue as a script reads it: finding an item by words, how one sits and where it fits, and the
 * materials the job builds from.
 */
import type { Rotation } from '../../../../core/model/types';
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { getRotatedSize } from '../../../../core/grid/footprint';
import { placeObjectCommand } from '../../../../core/model/command-build';
import { hasTrait, joinsSameItem } from '../../../../core/model/catalog/traits';
import { getAllItems, getCatalogItem, getOfferedItem, getPlaceableByRole, getPlaceableWhere, getRoadMaterials } from '../../../../state/catalog/catalog';
import { doorOf, doorwayCells, hasGate } from '../../../../state/objects/object-geometry';
import { executorDoor, placementPlan } from '../../../../tools/placement';
import { candidateObject } from '../../../../tools/objects';
import { defaultRoadId } from '../../defaults';
import { carriageway as roadSurface, settlePaving } from '../../reading/shortlist';
import { hasFront } from '../../reading/serialize';
import { strayObject } from '../../stroke';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome } from '../outcome';
import { SIDES, SIDE_WORDS, isCell, pt, turnToward, unique, type Side } from '../sides';
import type { KitContext } from '../context';

type Found = { id: string; name: string; names: string[]; w: number; h: number; category: string; load: number | string; traits: string; toString(): string };

/** The job's materials by the part each plays; outside a job, the catalogue's first of each. */
interface Palette {
  main: string; curb: string; accent: string; trim: string; bed: string; fence: string | null; trees: string[]; flowers: string[]; paving: string[];
  /** The fence of a line along water, a drop or the back of a platform; the job's fence where it drew no second. */
  rail: string | null;
  /** The accents the job's floors take in turn, the first its `accent`. */
  accents: string[];
}

/** The catalogue readers of one run. */
export function createItems(ctx: KitContext) {
  const { region, state, deps, guard, cellsIn } = ctx;

  /** A house's door in words: the side it is in the middle of, and the cells a path ends on to meet it on the house's centre. */
  const doorLine = (faces: Side, way: Rect): string =>
    `its door is in the middle of its ${faces} side, and a path ${way.area > 1 ? `${way.area} wide ends on ${way.toString()}` : `ends on ${pt({ x: way.x1, y: way.y1 })}`} to meet it squarely`;

  function footprint(id: string, x: number, y: number, rot: Rotation = 0): Rect {
    const item = getOfferedItem(id);
    if (!item) throw new Error(unknownId(id));
    const { w, h } = getRotatedSize(item, rot);
    const rect = new Rect(x, y, x + Math.ceil(w) - 1, y + Math.ceil(h) - 1) as Rect & { door?: Cell; front?: Cell; faces?: Side; way?: Rect };
    if (hasFront(item)) { rect.faces = ROTATION_FACING[rot]; rect.note = `its front faces ${rect.faces}`; }
    if (hasGate(item)) {
      const { gate, facing } = doorOf({ x, y, w, h }, rot);
      rect.door = gate;
      rect.front = { x: gate.x + facing.x, y: gate.y + facing.y };
      rect.way = boundsOf(doorwayCells({ x, y, w, h }, rot))!;
      rect.note = doorLine(rect.faces!, rect.way);
    }
    return rect;
  }

  /** The catalogue ids nearest a wrong one, so a refusal names what was probably meant. */
  function unknownId(id: string): string {
    const near = find(id.replace(/[-_]/g, ' '), { limit: 6 }).map((i) => i.id);
    return `unknown item "${id}"${near.length > 0 ? `; nearest ids: ${near.join(', ')}` : ''}; find(words) searches the catalogue`;
  }

  /** Anchors judged per scan, so a fit over a large rectangle stays cheap. */
  const FIT_SCAN = 1200;

  function fits(id: string, target: unknown = region, opts: { rot?: Rotation; toward?: unknown } = {}): Cell[] & { note?: string } {
    const item = getOfferedItem(id);
    if (!item) throw new Error(unknownId(id));
    const s = state(), exec = deps.getExecutor(), door = executorDoor(exec, s), g = guard();
    const out: Cell[] & { note?: string } = [];
    const cells = unique(cellsIn(target));
    for (const c of cells.slice(0, FIT_SCAN)) {
      if (!s.cells[c.y]?.[c.x] || (g && !g.has(c))) continue;
      // A facing turns the footprint, so an anchor is judged with the turn a put toward the same thing would give it.
      const rot = turnFor(id, c, opts.toward) ?? opts.rot ?? 0;
      const obj = candidateObject(item, c, rot, s);
      if ('refused' in placementPlan(door, obj, item)) continue;
      if (g && strayObject(g, [exec.getRegistry().resolve(placeObjectCommand(obj), s).object])) continue;
      out.push({ x: c.x, y: c.y });
    }
    if (cells.length > FIT_SCAN) out.note = `only the first ${FIT_SCAN} of ${cells.length} cells were judged; ask a smaller rectangle`;
    return out;
  }
  const describeItem = (id: string): Found | undefined => {
    const i = getOfferedItem(id);
    if (!i) return undefined;
    const lang = deps.interfaceLanguage?.() ?? 'en';
    const list = [...new Set([i.name.en, (i.name as Record<string, string | undefined>)[lang]].filter((n): n is string => !!n))];
    const names = list.join(' / ');
    const traits = i.traits.map((t) => ('radius' in t ? `${t.type} ${t.radius}` : t.type)).join('+') || 'none';
    const found: Found = {
      id: i.id, name: names, names: list, w: i.width, h: i.height, category: i.category, load: i.loadUnknown ? '?' : i.loadValue, traits,
      toString: () => `${i.id} ${i.width}x${i.height} "${names}" ${i.category}, ${traits}${i.rotatable ? ', rotatable' : ''}, load ${found.load}`,
    };
    return found;
  };

  function find(words: string, opts: { category?: string; limit?: number } = {}): Found[] {
    const asked = String(words).toLowerCase().split(/[\s,]+/).filter(Boolean);
    const scored = getAllItems().flatMap((i) => {
      if (!getOfferedItem(i.id) || (opts.category && i.category !== opts.category)) return [];
      const idWords = i.id.toLowerCase().split('-');
      const names = Object.values(i.name).join(' ').toLowerCase();
      // A word of the id counts most and its last word, the thing itself, more than its kind; a name or a part of a word less.
      const weight = (w: string): number => {
        if (idWords.includes(w)) return idWords[idWords.length - 1] === w ? 4 : 3;
        return names.includes(w) || i.id.includes(w) ? 2 : i.category === w ? 1 : 0;
      };
      const hits = asked.reduce((sum, w) => sum + weight(w), 0);
      // Equal matches come in a drawn order, so the first of a kind is not the same item in every job.
      return hits > 0 ? [{ id: i.id, hits, lot: Math.random() }] : [];
    });
    scored.sort((a, b) => b.hits - a.hits || a.lot - b.lot);
    return scored.slice(0, opts.limit ?? 12).flatMap((s) => describeItem(s.id) ?? []);
  }

  /** The paving a call that names none lays: the job's own main paving, else the catalogue's first. */
  const mainPaving = (): string => deps.shortlist?.paving[0] ?? defaultRoadId();

  /** What `toward` names as a rectangle to look at: a side of the selection, a cell, a rectangle, or the part of a piece things look at. */
  function lookedAt(toward: unknown, from: Rect): Rect | null {
    if (typeof toward === 'string') {
      const side = SIDE_WORDS[toward.toLowerCase()];
      if (!side) throw new Error(`toward takes a side (north, south, east, west), a cell, a Rect or a piece, got "${toward}"`);
      return from.shift(SIDES[side].x * 2, SIDES[side].y * 2);
    }
    if (toward instanceof Outcome) {
      const part = [toward.lane, toward.water, toward.centre, toward.rect, toward.top].find((r) => r instanceof Rect) as Rect | undefined;
      if (part) return part;
      return isCell(toward.at) ? new Rect(toward.at.x, toward.at.y, toward.at.x, toward.at.y) : null;
    }
    if (toward instanceof Rect) return toward;
    return isCell(toward) ? new Rect(toward.x, toward.y, toward.x, toward.y) : null;
  }

  /** The turn that faces `id`, anchored at `cell`, toward what `toward` names; undefined where the item has no front or nothing is named. */
  function turnFor(id: string, cell: Cell, toward: unknown): Rotation | undefined {
    const item = getOfferedItem(id);
    if (toward === undefined || toward === null || !hasFront(item)) return undefined;
    const from = footprint(id, Math.floor(cell.x), Math.floor(cell.y), 0);
    const to = lookedAt(toward, from);
    return to ? turnToward(from, to) : undefined;
  }
  const facingNote = (id: string, rot: Rotation): string => (hasFront(getCatalogItem(id)) && !hasGate(getCatalogItem(id)!) ? ` facing ${ROTATION_FACING[rot]}` : rot ? ` rot ${rot}` : '');
  const palette = ((): Palette => {
    const s = deps.shortlist;
    const main = s?.paving[0] ?? defaultRoadId();
    return {
      main, curb: s?.paving[1] ?? main, accent: s?.paving[2] ?? main, trim: s?.paving[3] ?? s?.paving[2] ?? main,
      bed: s?.bed ?? getRoadMaterials().find((i) => hasTrait(i, 'plantable'))?.id ?? main,
      fence: s?.edge ?? getPlaceableWhere((i) => joinsSameItem(i))[0]?.id ?? null,
      rail: s?.rail ?? s?.edge ?? getPlaceableWhere((i) => joinsSameItem(i))[0]?.id ?? null,
      // Copies: a script may write into its palette, and the job's own lists are read again every turn.
      trees: [...(s?.trees ?? getPlaceableByRole('canopy').slice(0, 2).map((i) => i.id))],
      flowers: [...(s?.flowers ?? getPlaceableByRole('groundcover').slice(0, 3).map((i) => i.id))],
      paving: [...(s?.paving ?? [main])],
      accents: [s?.paving[2] ?? main, ...(s?.accents ?? [])],
    };
  })();

  /** Settles which of the two paving sets drawn for the job it builds from; the pieces take it from then on. */
  function materials(n?: unknown): Outcome {
    const s = deps.shortlist;
    const said = (): string => `main ${palette.main}, curb ${palette.curb}, accent ${palette.accent}, trim ${palette.trim}`;
    const held = { main: palette.main, curb: palette.curb, accent: palette.accent, trim: palette.trim };
    if (!s?.other) return new Outcome({ ok: n !== 2, text: `materials: this job builds from ${said()}; a second set is taken before the job's first write, and none is on offer now`, ...held });
    if (n !== 1 && n !== 2) return new Outcome({ ok: false, text: 'materials: say which paving set the job builds from, materials(1) or materials(2)', ...held });
    settlePaving(s, n === 2);
    const main = s.paving[0] ?? palette.main;
    const accent = s.paving[2] ?? main;
    const accents = [accent, ...(s.accents ?? [])];
    Object.assign(palette, { main, curb: s.paving[1] ?? main, accent, trim: s.paving[3] ?? accent, paving: [...s.paving], accents });
    return new Outcome({ ok: true, text: `materials: paving set ${n} taken for the job: ${said()}`, main: palette.main, curb: palette.curb, accent: palette.accent, trim: palette.trim });
  }

  const carriageway = (): string => roadSurface() ?? palette.main;

  return { doorLine, footprint, unknownId, fits, describeItem, find, mainPaving, lookedAt, turnFor, facingNote, palette, materials, carriageway };
}

export type Items = ReturnType<typeof createItems>;
