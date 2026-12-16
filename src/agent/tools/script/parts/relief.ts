/** The relief of the ground as a script reads it: its levels, the steps between them, the stairs on those steps and the room kept for each stair still to come. */
import type { CatalogItem } from '../../../../core/model/types';
import { cellKey } from '../../../../core/grid/rect';
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { isRamp } from '../../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { getPlacedObjectSize } from '../../../../state/objects/object-geometry';
import { scanRampSites } from '../../../../tools/placement';
import { stairClimbs } from '../../reading/standing';
import { Rect, boundsOf, type Cell } from '../kit';
import { type Skipped } from '../outcome';
import { SIDES, pt, type Side } from '../sides';
import type { KitContext } from '../context';

/** More anchors than any map's steps offer, so one scan answers every step. */
const LANDING_SCAN = 100000;

interface Landing { ledge: Ledge; rect: Rect; text: string }

export interface Ledge { high: number; low: number; drop: number; down: Side; rect: Rect; length: number; mid: Cell; stairs: Cell[]; text: string }

type RampSite = { anchor: Cell; rampId: string; highElev: number; lowElev: number };

/** What the relief readings ask of the cell readings made before them. */
interface CellReading {
  at(a: number | Cell, b?: number): Record<string, unknown>;
  firm(c: Cell, level: unknown): boolean;
  frontOf(): Side;
}

/** The relief readers of one run, with the landings they keep until a write moves them. */
export function createRelief(ctx: KitContext, cells: CellReading) {
  const { state, region, cellsIn, deps, framed } = ctx;
  const { at, firm, frontOf } = cells;

  /** The landings as last read, or null once a write may have moved them. */
  let kept: Landing[] | null = null;
  /** Has the landings read again, after a write that may have moved them. */
  const forgetLandings = (): void => { kept = null; };

  /* ── the ground by level, and where it steps ───────────────────────── */

  /** One cell's ground in a level grid: its level (0-9, then a for 10), water, a bank, or a step between two levels. */
  const levelGlyph = (a: Record<string, unknown>): string => (a.water !== null ? '~' : a.edge === 'bank' ? '=' : a.edge === 'step' ? '^'
    : typeof a.level === 'number' ? (a.level < 10 ? String(a.level) : String.fromCharCode(87 + Math.min(a.level, 35))) : ' ');

  /** The dry ground of a rectangle by level: a grid of one character a cell with its x ruler, and each level's cells and bounds. */
  function levels(target: unknown = region): { level: number; cells: number; rect: Rect }[] & { text: string } {
    const r = boundsOf(cellsIn(target))!;
    const byLevel = new Map<number, Cell[]>();
    const rows: string[] = [];
    for (let y = r.y1; y <= r.y2; y++) {
      let row = '';
      for (let x = r.x1; x <= r.x2; x++) {
        const a = at(x, y);
        row += levelGlyph(a);
        if (a.water !== null || typeof a.level !== 'number') continue;
        const held = byLevel.get(a.level);
        if (held) held.push({ x, y }); else byLevel.set(a.level, [{ x, y }]);
      }
      rows.push(row);
    }
    const pad = `y${r.y2}-${r.y2} `.length;
    // The tens of x above the columns that are multiples of ten, and every column's last digit under them.
    const tens = Array.from({ length: r.w }, () => ' ');
    for (let x = r.x1; x <= r.x2; x++) if (x % 10 === 0) [...String(x / 10)].forEach((ch, k) => { if (x - r.x1 + k < r.w) tens[x - r.x1 + k] = ch; });
    const lines = [`${'x'.padEnd(pad)}${tens.join('')}`, `${''.padEnd(pad)}${Array.from({ length: r.w }, (_, k) => String((r.x1 + k) % 10)).join('')}`];
    for (let i = 0; i < rows.length;) {
      let j = i;
      while (j + 1 < rows.length && rows[j + 1] === rows[i]) j++;
      lines.push(`${(j > i ? `y${r.y1 + i}-${r.y1 + j}` : `y${r.y1 + i}`).padEnd(pad)}${rows[i]!}`);
      i = j + 1;
    }
    const found = [...byLevel].sort((p, q) => p[0] - q[0]).map(([level, cells]) => ({ level, cells: cells.length, rect: framed(boundsOf(cells)!) }));
    const text = [
      `Levels of ${r.toString()}, one character a cell, rows alike written once: a digit is the level (a is 10), ~ water, = a bank, ^ a step between two levels.`,
      ...lines,
      found.length > 0 ? found.map((f) => `level ${f.level}: ${f.cells} cells within ${f.rect.toString()}`).join('; ') : 'no dry ground',
    ].join('\n');
    // A script that read site() reaches for .levels here too, so the list answers under that name as well.
    return Object.assign(found, { text, levels: [...found], toString: () => text });
  }
  const climbed = stairClimbs;
  const LEDGES_SAID = 12;

  /** Every straight stretch in a rectangle where the ground steps from one level to another, longest first. */
  function ledges(target: unknown = region): Ledge[] & { text: string } {
    const r = boundsOf(cellsIn(target))!;
    const dry = (x: number, y: number): number | null => { const a = at(x, y); return a.water === null && typeof a.level === 'number' ? a.level : null; };
    // A step cell parts the two levels either side of it: across its row where the step runs east and west, across its column where it runs north and south.
    const lines = new Map<string, { upright: boolean; high: number; low: number; down: Side; cells: Cell[] }>();
    for (const c of r.cells()) {
      if (at(c).edge !== 'step') continue;
      const n = dry(c.x, c.y - 1), s = dry(c.x, c.y + 1), w = dry(c.x - 1, c.y), e = dry(c.x + 1, c.y);
      const upright = !(n !== null && s !== null && n !== s);
      const [p, q] = upright ? [w, e] : [n, s];
      if (p === null || q === null || p === q) continue;
      const down: Side = upright ? (p > q ? 'east' : 'west') : p > q ? 'south' : 'north';
      const key = `${upright ? `x${c.x}` : `y${c.y}`}:${p}:${q}`;
      const line = lines.get(key) ?? { upright, high: Math.max(p, q), low: Math.min(p, q), down, cells: [] };
      lines.set(key, line);
      line.cells.push(c);
    }
    const ramps = [...state().objects.values()].filter((o) => isRamp(getCatalogItem(o.catalogId))).map((o) => {
      const { w, h } = getPlacedObjectSize(o);
      const { x, y } = o.position;
      return { at: { x, y }, rect: new Rect(Math.floor(x), Math.floor(y), Math.ceil(x + w) - 1, Math.ceil(y + h) - 1) };
    });
    const found: Ledge[] = [];
    for (const line of lines.values()) {
      const along = (c: Cell): number => (line.upright ? c.y : c.x);
      const cells = [...line.cells].sort((p, q) => along(p) - along(q));
      for (let i = 0; i < cells.length;) {
        let j = i;
        while (j + 1 < cells.length && along(cells[j + 1]!) === along(cells[j]!) + 1) j++;
        const rect = framed(new Rect(cells[i]!.x, cells[i]!.y, cells[j]!.x, cells[j]!.y));
        const stairs = ramps.filter((o) => o.rect.intersect(rect) !== null).map((o) => o.at);
        const drop = line.high - line.low, length = j - i + 1;
        const text = `level ${line.high} down to ${line.low} going ${line.down}, along ${line.upright ? `x=${rect.x1}, y ${rect.y1} to ${rect.y2}` : `y=${rect.y1}, x ${rect.x1} to ${rect.x2}`} (${length} cell${length > 1 ? 's' : ''})`
          + (stairs.length > 0 ? `, with a stair at ${stairs.map(pt).join(' ')}` : climbed(drop) ? ', no stair' : `: ${drop} levels in one step, which no stair climbs`);
        const mid = { x: (rect.x1 + rect.x2) / 2, y: (rect.y1 + rect.y2) / 2 };
        found.push({ high: line.high, low: line.low, drop, down: line.down, rect, length, mid, stairs, text });
        i = j + 1;
      }
    }
    found.sort((p, q) => q.length - p.length || p.rect.y1 - q.rect.y1 || p.rect.x1 - q.rect.x1);
    const text = found.length === 0 ? `the ground of ${r.toString()} does not step`
      : [...found.slice(0, LEDGES_SAID).map((l) => l.text), ...(found.length > LEDGES_SAID ? [`and ${found.length - LEDGES_SAID} shorter, of ${found[LEDGES_SAID]!.length} cell${found[LEDGES_SAID]!.length > 1 ? 's' : ''} or fewer`] : [])].join('\n');
    return Object.assign(found, { text, toString: () => text });
  }

  /** The stair anchored at `anchor`: its cells, and the row below and the row above it that lie whole on one level, where a path ends. */
  const stairEnds = (anchor: Cell): { rect: Rect; foot: Rect; head: Rect; low: number; high: number } | null => {
    const o = [...state().objects.values()].find((t) => t.position.x === anchor.x && t.position.y === anchor.y && isRamp(getCatalogItem(t.catalogId)));
    if (!o) return null;
    const { w, h } = getPlacedObjectSize(o);
    const rect = framed(new Rect(Math.floor(anchor.x), Math.floor(anchor.y), Math.ceil(anchor.x + w) - 1, Math.ceil(anchor.y + h) - 1));
    const facing = ROTATION_FACING[o.rotation];
    const upDown = h !== w ? h > w : facing === 'south' || facing === 'north';
    const beyond: [Rect, { x: number; y: number }][] = upDown
      ? [[new Rect(rect.x1, rect.y1 - 1, rect.x2, rect.y1 - 1), SIDES.north], [new Rect(rect.x1, rect.y2 + 1, rect.x2, rect.y2 + 1), SIDES.south]]
      : [[new Rect(rect.x1 - 1, rect.y1, rect.x1 - 1, rect.y2), SIDES.west], [new Rect(rect.x2 + 1, rect.y1, rect.x2 + 1, rect.y2), SIDES.east]];
    // A stair's cells may stop short of the step it climbs, so each end is the first row within two that lies whole on a level.
    const settled = beyond.map(([end, d]) => {
      for (let k = 0; k <= 2; k++) {
        const r = end.shift(d.x * k, d.y * k);
        const level = at(r.x1, r.y1).level;
        if (typeof level === 'number' && r.cells().every((c) => firm(c, level))) return { rect: framed(r), level };
      }
      return null;
    });
    const [p, q] = settled;
    if (!p || !q || p.level === q.level) return null;
    const [below, above] = p.level < q.level ? [p, q] : [q, p];
    return { rect, foot: below.rect, head: above.rect, low: below.level, high: above.level };
  };

  const isLedge = (v: unknown): v is Ledge => typeof v === 'object' && v !== null && (v as Ledge).rect instanceof Rect
    && typeof (v as Ledge).high === 'number' && typeof (v as Ledge).low === 'number' && typeof (v as Ledge).down === 'string' && Object.prototype.hasOwnProperty.call(SIDES, (v as Ledge).down);
  /** Where a stair of the step would stand: the legal anchors on it nearest its middle first, and the stair they are for. */
  const stairSites = (L: Ledge, sites: readonly RampSite[]): { anchors: Cell[]; item: CatalogItem } | null => {
    const upright = L.down === 'east' || L.down === 'west';
    const on = sites.filter((f) => f.highElev === L.high && f.lowElev === L.low && (upright
      ? Math.abs(f.anchor.x - L.rect.x1) <= 1 && f.anchor.y >= L.rect.y1 && f.anchor.y <= L.rect.y2
      : Math.abs(f.anchor.y - L.rect.y1) <= 1 && f.anchor.x >= L.rect.x1 && f.anchor.x <= L.rect.x2));
    const item = on[0] ? getCatalogItem(on[0].rampId) : undefined;
    if (!item) return null;
    const half = (Math.min(item.width, item.height) - 1) / 2, want = upright ? L.mid.y : L.mid.x;
    const along = (c: Cell): number => (upright ? c.y : c.x);
    return { anchors: on.map((f) => f.anchor).sort((p, q) => Math.abs(along(p) + half - want) - Math.abs(along(q) + half - want)), item };
  };

  /**
   * The room kept for a stair between two neighbouring levels that no stair joins yet, one landing a pair: the cells
   * `stair(ledge)` would take there now, with the row above and the row below it. Things and water asked onto it are left out.
   */
  function landings(): Landing[] {
    if (kept) return kept;
    kept = [];
    const all = ledges(region).filter((l) => climbed(l.drop));
    if (all.length === 0) return kept;
    // Two steps lie between the same two levels where the ground above them is one piece and the ground below them is one piece.
    const piece = new Map<string, number>();
    let pieces = 0;
    const pieceOf = (seed: Cell): number | null => {
      const level = at(seed).level;
      if (typeof level !== 'number' || !firm(seed, level)) return null;
      const known = piece.get(cellKey(seed.x, seed.y));
      if (known !== undefined) return known;
      const id = pieces++, queue = [seed];
      piece.set(cellKey(seed.x, seed.y), id);
      while (queue.length > 0) {
        const c = queue.pop()!;
        for (const d of Object.values(SIDES)) {
          const n = { x: c.x + d.x, y: c.y + d.y }, key = cellKey(n.x, n.y);
          if (piece.has(key) || !region.grow(1).contains(n.x, n.y) || !firm(n, level)) continue;
          piece.set(key, id);
          queue.push(n);
        }
      }
      return id;
    };
    const pairs = new Map<string, Ledge[]>();
    for (const l of all) {
      const d = SIDES[l.down], c = { x: l.rect.x1, y: l.rect.y1 };
      const high = pieceOf({ x: c.x - d.x, y: c.y - d.y }), low = pieceOf({ x: c.x + d.x, y: c.y + d.y });
      const key = high === null || low === null ? `step ${l.rect.toString()}` : `${high}:${low}`;
      pairs.set(key, [...(pairs.get(key) ?? []), l]);
    }
    const sites = scanRampSites(deps, { x: region.cx, y: region.cy }, LANDING_SCAN);
    const front = frontOf();
    for (const steps of pairs.values()) {
      if (steps.some((l) => l.stairs.length > 0)) continue;
      // The step toward the way into the place first, then the longest.
      for (const l of [...steps].sort((p, q) => Number(q.down === front) - Number(p.down === front) || q.length - p.length)) {
        const fit = stairSites(l, sites);
        if (!fit) continue;
        const upright = l.down === 'east' || l.down === 'west', d = SIDES[l.down];
        const across = Math.min(fit.item.width, fit.item.height), long = Math.max(fit.item.width, fit.item.height);
        const want = upright ? l.mid.y : l.mid.x, first = upright ? fit.anchors[0]!.y : fit.anchors[0]!.x;
        // A stair stands on the half cell of an odd step's middle where it can, so the landing holds both that place and the nearest whole one.
        const centred = Math.round((want - (across - 1) / 2) * 2) / 2;
        const near = Math.abs(first + (across - 1) / 2 - want) <= 0.5;
        const [lo, hi] = near
          ? [Math.min(Math.floor(centred), first), Math.max(Math.ceil(centred + across) - 1, first + across - 1)]
          : [first, first + across - 1];
        const line = upright ? l.rect.x1 : l.rect.y1, step = upright ? d.x : d.y;
        const [from, to] = [Math.min(line - step, line + step * long), Math.max(line - step, line + step * long)];
        const rect = upright ? new Rect(from, lo, to, hi) : new Rect(lo, from, hi, to);
        kept.push({
          ledge: l, rect,
          text: `Room is kept for the stair between level ${l.high} and level ${l.low}: ${rect.toString()} on the step going ${l.down}; stair(ledge) takes it, and until those levels have a stair things and water asked onto it are left out.`,
        });
        break;
      }
    }
    return kept;
  }

  /** The landing a rectangle would take a cell of, with the sentence a refusal gives. */
  function landingUnder(r: Rect | null): (Landing & { why: string }) | null {
    if (!r) return null;
    const held = landings().find((l) => l.rect.intersect(r) !== null);
    return held ? { ...held, why: `${held.rect.toString()} is kept for the stair between level ${held.ledge.high} and level ${held.ledge.low} (the step going ${held.ledge.down}): `
      + 'set it with stair(ledge) first, or stand this clear of it; the room is free again once those levels have a stair' } : null;
  }

  /** Cells split into those off every landing and those on one, each of the second with its reason; water keeps a cell's margin, since its bank takes the cell beside it. */
  function offLandings(cells: readonly Cell[], margin = 0): { free: Cell[]; held: Skipped[] } {
    const list = landings();
    if (list.length === 0) return { free: [...cells], held: [] };
    const free: Cell[] = [], held: Skipped[] = [];
    for (const c of cells) {
      const on = list.find((l) => l.rect.grow(margin).contains(c.x, c.y));
      if (on) held.push({ ...c, why: `kept for the stair between level ${on.ledge.high} and level ${on.ledge.low}` });
      else free.push(c);
    }
    return { free, held };
  }

  /** What lies in the cells a stair would take on a step, at the place along it nearest `want` with the least in its way; null where nothing read here bars it. */
  const stairBars = (L: Ledge, want: number, item: CatalogItem): string | null => {
    const upright = L.down === 'east' || L.down === 'west';
    const d = SIDES[L.down];
    const across = Math.min(item.width, item.height), long = Math.max(item.width, item.height);
    const [from, to] = upright ? [L.rect.y1, L.rect.y2] : [L.rect.x1, L.rect.x2];
    const takes = `A stair lies on the step and the ${long - 1} cells of lower ground beyond it, ${across} wide`;
    if (to - from + 1 < across) return `${takes}, and this step is ${L.length} cell${L.length > 1 ? 's' : ''} long`;
    const line = upright ? L.rect.x1 : L.rect.y1;
    // Ground a stair cannot take weighs before things, which a script may clear.
    let best: { rect: Rect; bars: string[]; ground: number; cells: number; off: number } | undefined;
    for (let p = from; p + across - 1 <= to; p++) {
      const off = Math.abs(p + (across - 1) / 2 - want);
      const things = new Map<string, Cell[]>(), wet: Cell[] = [], uneven: Cell[] = [], taken: Cell[] = [];
      for (let j = 0; j < across; j++) {
        for (let k = 0; k < long; k++) {
          const c = upright ? { x: line + d.x * k, y: p + j } : { x: p + j, y: line + d.y * k };
          const a = at(c);
          taken.push(c);
          const thing = typeof a.fixed === 'string' ? `the ${a.fixed}` : typeof a.object === 'string' ? a.object : null;
          if (thing) things.set(thing, [...(things.get(thing) ?? []), c]);
          else if (k === 0) continue;
          else if (a.water !== null || a.edge === 'bank') wet.push(c);
          else if (a.level !== L.low || a.edge !== null) uneven.push(c);
        }
      }
      const said = (cells: readonly Cell[]): string => `${cells.slice(0, 4).map(pt).join(' ')}${cells.length > 4 ? ` and ${cells.length - 4} more` : ''}`;
      const bars = [...[...things].map(([name, cells]) => `${name} stands at ${said(cells)}`),
        ...(wet.length > 0 ? [`water or its bank lies at ${said(wet)}`] : []), ...(uneven.length > 0 ? [`the ground at ${said(uneven)} is not level ${L.low}`] : [])];
      const ground = wet.length + uneven.length, cells = [...things.values()].reduce((n, list) => n + list.length, ground);
      const nearer = !best || ground < best.ground || (ground === best.ground && (cells < best.cells || (cells === best.cells && off < best.off)));
      if (nearer) best = { rect: boundsOf(taken)!, bars, ground, cells, off };
    }
    return !best || best.cells === 0 ? null : `${takes}. Where the least is in its way, ${best.rect.toString()}, ${best.bars.join('; ')}`;
  };

  return { forgetLandings, levels, climbed, ledges, stairEnds, isLedge, landings, landingUnder, offLandings, stairBars };
}
