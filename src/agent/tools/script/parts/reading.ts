/**
 * The ground as a script reads it: one cell, a rectangle as text, the selection as a site with what arrives at its
 * edges, the levels and the steps between them, the room kept for each stair, and the checks and searches the tools answer.
 */
import type { CatalogItem } from '../../../../core/model/types';
import { cellKey } from '../../../../core/grid/rect';
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { isBuildableZone } from '../../../../core/game/zones';
import { isCoatingItem, isCrossing, isRamp, standsOnCoating } from '../../../../core/model/traits';
import { getCatalogItem, isDecoration } from '../../../../state/catalog';
import { getObjectIndex } from '../../../../state/object-index';
import { getPlacedObjectSize, hasGate, hasHalfStep } from '../../../../state/object-geometry';
import { groundUnder, hasFront, regionTokens, REGION_CAP } from '../../reading/serialize';
import { terrainRectUnder } from '../../cells';
import { groundLevels } from '../../../../view/map2d/capture/ground-levels';
import { landmarkName, zoneName } from '../../reading/game-terms';
import { scanRampSites } from '../../defs/search';
import { fixedLandmarks, stairClimbs, standingLines } from '../../reading/standing';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome, type Skipped } from '../outcome';
import { SIDES, STEPS4, keyOf, pt, unique, type Side } from '../sides';
import type { KitContext } from '../context';

/** More anchors than any map's steps offer, so one scan answers every step. */
const LANDING_SCAN = 100000;

interface Landing { ledge: Ledge; rect: Rect; text: string }

export interface Entry { side: Side; rect: Rect; wide: number; paving: string }

export interface Ledge { high: number; low: number; drop: number; down: Side; rect: Rect; length: number; mid: Cell; stairs: Cell[]; text: string }

type RampSite = { anchor: Cell; rampId: string; highElev: number; lowElev: number };

/** The ground readers of one run, with the landings they keep until a write moves them. */
export function createReading(ctx: KitContext) {
  const { state, guard, region, cellsIn, looked, session, selected, deps, rectOf, invoke, framed } = ctx;

  /** The landings as last read, or null once a write may have moved them. */
  let kept: Landing[] | null = null;
  /** Has the landings read again, after a write that may have moved them. */
  const forgetLandings = (): void => { kept = null; };

  function at(a: number | Cell, b?: number): Record<string, unknown> {
    const x = Math.round(typeof a === 'number' ? a : a.x), y = Math.round(typeof a === 'number' ? b ?? NaN : a.y);
    const s = state();
    const g = groundUnder(s, x, y);
    const zone = s.cells[y]?.[x]?.zone;
    const here = getObjectIndex(s).byCell.get(cellKey(x, y)) ?? [];
    const solid = here.find((e) => !e.coating), coat = here.find((e) => e.coating);
    return {
      x, y,
      level: g.kind === 'mountain' || g.kind === 'water' ? g.elevation : g.kind === 'bare' ? 0 : null,
      water: g.kind === 'water' ? true : null,
      waterLevel: g.kind === 'water' ? g.elevation : null,
      edge: g.kind === 'bank' || g.kind === 'step' ? g.kind : null,
      object: solid?.obj.catalogId ?? null,
      objectId: solid?.obj.id ?? null,
      fixed: (solid && landmarkName(solid.obj)) ?? null,
      faces: solid && hasFront(getCatalogItem(solid.obj.catalogId)) ? ROTATION_FACING[solid.obj.rotation] : null,
      paving: coat?.obj.catalogId ?? null,
      zone: zone === undefined ? 'off' : zoneName(zone),
      buildable: zone !== undefined && isBuildableZone(zone),
    };
  }

  /** Why nothing of `itemId` (or no ground edit) took at a cell, from what stands there. */
  function whyNot(c: Cell, fallback: string, itemId?: string): string {
    const g = guard();
    if (g && !g.has(c)) return 'outside the selection';
    const a = at(c);
    if (!a.buildable) return 'not buildable ground';
    if (typeof a.fixed === 'string') return `on the ${a.fixed}, a landmark of the map that nothing is built on`;
    if (typeof a.object === 'string' && a.object !== itemId) return `occupied by ${a.object}`;
    const item = itemId ? getCatalogItem(itemId) : undefined;
    if (typeof a.paving === 'string' && item && !isCoatingItem(item) && !standsOnCoating(item, getCatalogItem(a.paving)!)) return 'on paving';
    if (item && a.edge) return a.edge === 'bank' ? 'on a bank (half water)' : 'on a level edge';
    if (item && a.water) return 'on water';
    if (!item) {
      const beside = new Rect(c.x - 1, c.y - 1, c.x + 1, c.y + 1).cells().map((n) => at(n).object).find((o) => typeof o === 'string');
      if (beside) return `beside ${String(beside)}, whose ground stays as it is`;
    }
    return fallback;
  }

  /** Which way each thing with a front in `r` faces, a line an item; empty where none stands. */
  function facingLines(r: Rect): string[] {
    const by = new Map<string, string[]>();
    for (const o of state().objects.values()) {
      if (o.locked || !r.contains(Math.floor(o.position.x), Math.floor(o.position.y)) || !hasFront(getCatalogItem(o.catalogId))) continue;
      by.set(o.catalogId, [...(by.get(o.catalogId) ?? []), `(${o.position.x},${o.position.y}) ${ROTATION_FACING[o.rotation]}`]);
    }
    if (by.size === 0) return [];
    return ['Facing (the way each front looks):', ...[...by].slice(0, 30).map(([id, at]) => `${id}: ${at.slice(0, 24).join(' ')}${at.length > 24 ? ` ... ${at.length} in all` : ''}`)];
  }

  /** Text that also answers `.text`, as every other reader's result does. */
  const worded = (text: string): string => Object.assign(new String(text), { text }) as unknown as string;
  function look(target: unknown = region): string {
    const r = boundsOf(cellsIn(target))!;
    const tiles: Rect[] = [];
    for (let y = r.y1; y <= r.y2; y += REGION_CAP) {
      for (let x = r.x1; x <= r.x2; x += REGION_CAP) tiles.push(new Rect(x, y, Math.min(r.x2, x + REGION_CAP - 1), Math.min(r.y2, y + REGION_CAP - 1)));
    }
    const text = [...tiles.map((t) => regionTokens(state(), t)), ...facingLines(r)].join('\n');
    looked();
    if (!session.legendShown) { session.legendShown = true; return worded(text); }
    return worded(text.split('\n')
      .filter((line) => !line.startsWith('Legend:') && !line.startsWith('Objects: catalogId'))
      .map((line) => line.replace(/ by row: xA-B t is .*$/, ':'))
      .join('\n'));
  }

  function free(target: unknown = region): Cell[] {
    return unique(cellsIn(target)).filter((c) => {
      const a = at(c);
      return a.buildable && a.object === null && a.paving === null && a.edge === null && a.water === null && !landingUnder(new Rect(c.x, c.y, c.x, c.y));
    });
  }
  /** The side of `r` nearest the edge of the selection: where a visitor arrives when nothing says otherwise. */
  const arrival = (r: Rect): Side => {
    const gaps: [Side, number][] = [['south', region.y2 - r.y2], ['north', r.y1 - region.y1], ['west', r.x1 - region.x1], ['east', region.x2 - r.x2]];
    gaps.sort((a, b) => a[1] - b[1]);
    // Among the sides about as near the edge, the one a path outside already leads to.
    const near = gaps.filter((g) => g[1] <= gaps[0]![1] + 2).map((g) => g[0]);
    const led = entries().find((e) => near.includes(e.side));
    return led?.side ?? gaps[0]![0];
  };
  let entryCache: Entry[] | null = null;
  /** Where paving outside the selection touches its edge, widest first: the places a visitor arrives. */
  function entries(): Entry[] {
    if (entryCache) return entryCache;
    const found: Entry[] = [];
    const lines: [Side, Cell[], number, number][] = [
      ['north', new Rect(region.x1, region.y1 - 1, region.x2, region.y1 - 1).cells(), 0, 1],
      ['south', new Rect(region.x1, region.y2 + 1, region.x2, region.y2 + 1).cells(), 0, -1],
      ['west', new Rect(region.x1 - 1, region.y1, region.x1 - 1, region.y2).cells(), 1, 0],
      ['east', new Rect(region.x2 + 1, region.y1, region.x2 + 1, region.y2).cells(), -1, 0],
    ];
    for (const [side, line, dx, dy] of lines) {
      let run: Cell[] = [];
      const close = (): void => {
        if (run.length === 0) return;
        const inner = run.map((c) => ({ x: c.x + dx, y: c.y + dy }));
        found.push({ side, rect: boundsOf(inner)!, wide: run.length, paving: String(at(run[0]!).paving) });
        run = [];
      };
      for (const c of line) { if (typeof at(c).paving === 'string') run.push(c); else close(); }
      close();
    }
    entryCache = found.sort((a, b) => b.wide - a.wide);
    return entryCache;
  }
  /** The selection read as a site: its levels and water, and what lies just outside each side. */
  function site(): Record<string, unknown> {
    const byLevel = new Map<number, Cell[]>();
    const wet: Cell[] = [];
    let steps = 0;
    for (const c of region.cells()) {
      const a = at(c);
      if (a.water) wet.push(c);
      else if (a.edge === 'step') steps++;
      else if (typeof a.level === 'number') byLevel.set(a.level, [...(byLevel.get(a.level) ?? []), c]);
    }
    const levels = [...byLevel].sort((a, b) => b[1].length - a[1].length).map(([level, cells]) => ({ level, cells: cells.length, rect: boundsOf(cells)! }));
    const water = wet.length > 0 ? { cells: wet.length, rect: boundsOf(wet)! } : null;
    const sides: Record<string, { level: number | null; water: number; higher: boolean; lower: boolean; buildings: string[]; entries: Entry[] }> = {};
    const base = levels[0]?.level ?? 0;
    const bands: Record<Side, Rect> = {
      north: new Rect(region.x1, region.y1 - 4, region.x2, region.y1 - 1), south: new Rect(region.x1, region.y2 + 1, region.x2, region.y2 + 4),
      west: new Rect(region.x1 - 4, region.y1, region.x1 - 1, region.y2), east: new Rect(region.x2 + 1, region.y1, region.x2 + 4, region.y2),
    };
    for (const side of ['north', 'south', 'west', 'east'] as Side[]) {
      const seen = bands[side].cells().map((c) => at(c));
      const counts = new Map<number, number>();
      for (const a of seen) if (typeof a.level === 'number' && !a.water) counts.set(a.level, (counts.get(a.level) ?? 0) + 1);
      const level = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      const buildings = [...new Set(seen.map((a) => a.object).filter((o): o is string => typeof o === 'string' && hasGate(getCatalogItem(o) ?? { category: 'decoration' as never, width: 0, height: 0 })))];
      sides[side] = {
        level, water: seen.filter((a) => a.water).length, higher: level !== null && level > base, lower: level !== null && level < base,
        buildings, entries: entries().filter((e) => e.side === side),
      };
    }
    const says = [
      `${region.w}x${region.h}`,
      levels.length === 0 ? 'no dry ground' : levels.length === 1 ? `level ground at ${base}` : `ground on ${levels.length} levels: ${levels.map((l) => `${l.level} over ${l.rect.toString()} (${l.cells} cells)`).join(', ')}`,
      water ? `water over ${water.cells} cells within ${water.rect.toString()}` : 'no water',
      ...(steps > 0 ? [`${steps} cells of level edge`] : []),
      ...(['north', 'south', 'west', 'east'] as Side[]).map((side) => {
        const v = sides[side]!;
        const parts = [
          ...v.entries.map((e) => `a path arrives at ${e.rect.toString()} (${e.wide} wide)`),
          ...(v.higher ? [`higher ground (level ${v.level})`] : []), ...(v.lower ? [`lower ground (level ${v.level})`] : []),
          ...(v.water > 0 ? ['water'] : []), ...(v.buildings.length > 0 ? [`${v.buildings.join(', ')}`] : []),
        ];
        return `outside to the ${side}: ${parts.length > 0 ? parts.join(', ') : 'open ground'}`;
      }),
    ].join('; ');
    // What already stands is read as the order's opening reads it, so a script and the order agree.
    const area = selected ? { x1: region.x1, y1: region.y1, x2: region.x2, y2: region.y2 } : null;
    const fixed = fixedLandmarks(state(), area, deps.interfaceLanguage?.());
    const landmarks = fixed.map((f) => ({ ...f, rect: new Rect(f.rect.x1, f.rect.y1, f.rect.x2, f.rect.y2) }));
    const standing = [...landmarks.filter((f) => f.relation?.kind !== 'far').map((f) => `${f.text}.`), ...standingLines(state(), area)];
    const text = `${says}\n${standing.join('\n')}`;
    const out = { levels, water, steps, sides, entries: entries(), landmarks, standing, text, toString: () => text };
    return out;
  }
  const bare = (c: Cell): boolean => { const a = at(c); return a.paving === null && a.object === null && a.water === null && a.edge === null; };
  /** The side a visitor comes in by, and the line of the place: the middle line of the selection running in from that side. */
  const frontOf = (): Side => session.front ?? arrival(region);
  const uprightPlace = (): boolean => { const f = frontOf(); return f === 'south' || f === 'north'; };
  /** The image of a cell across the middle line of `r` that runs with the line of the place. */
  const acrossLine = (c: Cell, r: Rect): Cell => (uprightPlace() ? { x: r.x1 + r.x2 - c.x, y: c.y } : { x: c.x, y: r.y1 + r.y2 - c.y });
  /** Ground a thing or paving can take: whole, dry and at `level`. */
  const firm = (c: Cell, level: unknown): boolean => { const a = at(c); return a.level === level && a.water === null && a.edge === null; };
  const open = (c: Cell, level: unknown): boolean => firm(c, level) && bare(c);

  /** The pieces of the walk in r, largest first: paving and what carries a path over a step or water, joined cell to cell. */
  function walkPieces(r: Rect): Cell[][] {
    const walked = (c: Cell): boolean => {
      const a = at(c);
      if (a.paving !== null) return true;
      const item = typeof a.object === 'string' ? getCatalogItem(a.object) : undefined;
      return item !== undefined && isCrossing(item);
    };
    const cells = r.cells().filter(walked), on = new Set(cells.map(keyOf)), seen = new Set<string>();
    const pieces: Cell[][] = [];
    for (const start of cells) {
      if (seen.has(keyOf(start))) continue;
      const piece: Cell[] = [], stack = [start];
      seen.add(keyOf(start));
      while (stack.length > 0) {
        const c = stack.pop()!;
        piece.push(c);
        for (const d of STEPS4) {
          const n = { x: c.x + d.x, y: c.y + d.y };
          if (on.has(keyOf(n)) && !seen.has(keyOf(n))) { seen.add(keyOf(n)); stack.push(n); }
        }
      }
      pieces.push(piece);
    }
    return pieces.sort((x, y) => y.length - x.length);
  }

  async function check(target: unknown = region): Promise<Outcome> {
    const r = rectOf(target, 'check(r)');
    const result = await invoke('check_build', { x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2 }, true);
    looked();
    // A near-symmetry is reported as a count to weigh, since only the designer knows whether the sides were meant to match.
    const findings = result.content.split('\n').map((line) => {
      const m = /^The layout is (\d+)% its own mirror image about the (vertical|horizontal) line (axis[XY] [\d.]+), so it was meant to match, but (\d+) cells do not: (.*)$/.exec(line);
      if (!m) return line;
      const examples = m[5]!.split('; ').slice(0, 3).join('; ');
      return `Near-symmetry (${m[1]}% about ${m[3]}): ${m[4]} cells differ, e.g. ${examples.replace(/\.+$/, '')}. Ignore unless the two sides were meant to match.`;
    });
    // Two faults the audit does not see: a thing standing where a stair is entered, and a thing beside the line of a planned place that is neither on it nor matched across it.
    const solid = [...state().objects.values()].filter((o) => {
      const { w, h } = getPlacedObjectSize(o);
      return o.position.x + w > r.x1 && o.position.x <= r.x2 && o.position.y + h > r.y1 && o.position.y <= r.y2
        && at({ x: Math.floor(o.position.x), y: Math.floor(o.position.y) }).objectId === o.id;
    });
    const mine: string[] = [];
    for (const o of solid) {
      const made = getCatalogItem(o.catalogId);
      if (!made) continue;
      const { w, h } = getPlacedObjectSize(o);
      if (isRamp(made)) {
        const x1 = Math.floor(o.position.x), y1 = Math.floor(o.position.y), x2 = Math.ceil(o.position.x + w) - 1, y2 = Math.ceil(o.position.y + h) - 1;
        const facing = ROTATION_FACING[o.rotation];
        const upDown = h !== w ? h > w : facing === 'south' || facing === 'north';
        const ends = upDown ? [new Rect(x1, y1 - 1, x2, y1 - 1), new Rect(x1, y2 + 1, x2, y2 + 1)]
          : [new Rect(x1 - 1, y1, x1 - 1, y2), new Rect(x2 + 1, y1, x2 + 1, y2)];
        // A landmark at a stair's end is what the stair leads onto, not a thing in its way.
        const inWay = ends.flatMap((e) => e.cells()).map((c) => at(c)).find((a) => typeof a.objectId === 'string' && a.objectId !== o.id && a.fixed === null && !isRamp(getCatalogItem(String(a.object)) ?? made));
        if (inWay) mine.push(`${String(inWay.object)} at (${String(inWay.x)},${String(inWay.y)}) stands where the stair at (${x1},${y1}) is entered: move it off the stair's foot and head.`);
        // A stair is on the line of the place or has its image across it.
        const way = session.line;
        if (way) {
          const centre2 = (t: typeof o): number => {
            const size = getPlacedObjectSize(t);
            return way.upright ? 2 * t.position.x + size.w : 2 * t.position.y + size.h;
          };
          const depth = (t: typeof o): number => (way.upright ? t.position.y : t.position.x);
          const matched = centre2(o) === way.mid2 || solid.some((t) => {
            const other = getCatalogItem(t.catalogId);
            return t !== o && other !== undefined && isRamp(other) && centre2(t) === 2 * way.mid2 - centre2(o) && depth(t) === depth(o);
          });
          if (!matched) mine.push(`The stair at (${o.position.x},${o.position.y}) is neither on the line of the place nor matched by a stair across it: centre it, or give the other side its image.`);
        }
        continue;
      }
      const line = session.line;
      if (!line || isDecoration(o)) continue;
      const mid2 = (t: typeof o): number => {
        const size = getPlacedObjectSize(t);
        return line.upright ? 2 * t.position.x + size.w : 2 * t.position.y + size.h;
      };
      const off = Math.abs(mid2(o) - line.mid2) / 2;
      if (off === 0 || off > 1.5) continue;
      // Half a cell is what a thing of whole cells cannot help where its width and the line differ in parity.
      if (off === 0.5 && !hasHalfStep(made)) continue;
      const level = (t: typeof o): number => (line.upright ? t.position.y : t.position.x);
      const twin = solid.some((t) => t !== o && t.catalogId === o.catalogId && mid2(t) === 2 * line.mid2 - mid2(o) && level(t) === level(o));
      if (!twin) mine.push(`${o.catalogId} at (${o.position.x},${o.position.y}) stands ${off} of a cell off the line of the place with nothing to match it across the line: centred() stands it on the line.`);
    }
    // Water this job made whose outline is a plain rectangle reads as a tank.
    const wet = new Set(session.wet ?? []);
    const seenWet = new Set<string>();
    for (const start of r.cells()) {
      if (!wet.has(keyOf(start)) || seenWet.has(keyOf(start)) || at(start).water === null) continue;
      const body: Cell[] = [], stack = [start];
      seenWet.add(keyOf(start));
      while (stack.length > 0) {
        const c = stack.pop()!;
        body.push(c);
        for (const d of STEPS4) {
          const n = { x: c.x + d.x, y: c.y + d.y };
          if (!seenWet.has(keyOf(n)) && r.contains(n.x, n.y) && at(n).water !== null) { seenWet.add(keyOf(n)); stack.push(n); }
        }
      }
      const box = boundsOf(body);
      if (!box || box.w < 4 || box.h < 4) continue;
      const rim = box.cells().filter((c) => c.x === box.x1 || c.x === box.x2 || c.y === box.y1 || c.y === box.y2);
      if (rim.every((c) => at(c).water !== null)) {
        mine.push(`The water at ${box.toString()} is a plain rectangle: give it an outline with a reason (mere() and lake() draw one, with a planted bank and an island) or it reads as a tank.`);
      }
    }
    // A place of several grounds with no group on any of them is planting round buildings and nothing to do there.
    if (session.line && Object.keys(session.groups ?? {}).length === 0 && state().objects.size > 0) {
      mine.push('No ground of this place has a group people use yet (seats at a table, a swing, a picnic): furnish(g) lays one on a ground, beside what stands there; rows of one plant are not a use.');
    }
    // A length of path that stands apart is told where it comes nearest the walk, since "not joined" alone names no mend.
    const apart = findings.map((l, i) => ({ i, m: /^\d+ path cells near \((\d+),(\d+)\) are not joined to the main network$/.exec(l) })).filter((f) => f.m);
    if (apart.length > 0) {
      const pieces = walkPieces(region);
      const main = pieces[0] ?? [];
      for (const { i, m } of apart) {
        const own = pieces.slice(1).find((p) => p.some((c) => c.x === Number(m![1]) && c.y === Number(m![2])));
        if (!own) continue;
        let from = own[0]!, to = main[0], far = Infinity;
        for (const a of own) {
          for (const b of main) {
            const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
            if (d < far) { far = d; from = a; to = b; }
          }
        }
        if (!to) continue;
        const la = at(from).level, lb = at(to).level;
        const between = new Rect(from.x, from.y, to.x, to.y).cells().filter((c) => !(c.x === from.x && c.y === from.y) && !(c.x === to.x && c.y === to.y));
        const how = between.some((c) => at(c).water !== null) ? 'with water between, so route() between them lays the bridge'
          : la === null || lb === null || la !== lb || between.some((c) => at(c).level !== la) ? 'with a step between, so route() between them lays the stair'
            : 'both on one level, so paving the cells between joins them';
        const gap = far - 1;
        findings[i] += `; it comes nearest the walk at ${pt(from)}, ${gap === 0 ? 'beside' : `${gap} cell${gap === 1 ? '' : 's'} short of`} ${pt(to)}, ${how} (paths join where paving, a stair or a bridge touch side to side)`;
      }
    }
    const clean = (l: string): boolean => /^Nothing to report|^No (issues|faults)|^No fault found/i.test(l);
    const all = [...findings.filter((l) => l.trim() !== '' && !clean(l)), ...mine];
    // A finding is printed in full once in a job; a later check that meets it again counts it, so the same lines are not read ten times over.
    const keyOfLine = (l: string): string => {
      const near = /^Near-symmetry \(\d+% about (axis[XY] [\d.]+)\)/.exec(l);
      if (near) return `near ${near[1]}`;
      const gaps = /^(\S+ along (?:row|column) [xy]=\d+) has uneven gaps/.exec(l);
      if (gaps) return `gaps ${gaps[1]}`;
      return l.replace(/^\d+ path cells near/, 'path cells near').replace(/; it comes nearest the walk at .*$/, '');
    };
    const kindOf = (l: string): [string, string] => (/^Near-symmetry/.test(l) ? ['note on symmetry', 'notes on symmetry']
      : /has uneven gaps/.test(l) ? ['note on spacing', 'notes on spacing']
        : /not joined to the main network/.test(l) ? ['length of path not joined', 'lengths of path not joined']
          : /lead nowhere/.test(l) ? ['path end that leads nowhere', 'path ends that lead nowhere']
            : /door/.test(l) ? ['door and its path', 'doors and their paths']
              : /off the line|neither on the line/.test(l) ? ['thing off the line', 'things off the line']
                : /where the stair/.test(l) ? ['thing in a stair\'s way', 'things in a stair\'s way']
                  : /group people use/.test(l) ? ['place with nothing to do in it', 'places with nothing to do in them']
                    : /plain rectangle|water is in two pieces/.test(l) ? ['fault in the water\'s outline', 'faults in the water\'s outline']
                      : /mirror image/.test(l) ? ['side that does not match its mirror', 'sides that do not match their mirror']
                        : /not centred on it|off the middle of its island/.test(l) ? ['thing off the middle of its bed', 'things off the middle of their beds']
                          : /backs to|turn it round/.test(l) ? ['seat that faces away', 'seats that face away'] : ['other finding', 'other findings']);
    const before = new Set(session.said ?? []);
    const advisory = (l: string): boolean => /^Near-symmetry|has uneven gaps/.test(l);
    const fresh = all.filter((l) => !before.has(keyOfLine(l)));
    // A note met again is passed over; a fault met again is counted, so the place is never called clean while one stands.
    const again = all.filter((l) => before.has(keyOfLine(l)) && !advisory(l));
    session.said = [...before, ...fresh.map(keyOfLine)];
    const counts = new Map<string, { n: number; words: [string, string] }>();
    for (const l of again) {
      const words = kindOf(l);
      counts.set(words[0], { n: (counts.get(words[0])?.n ?? 0) + 1, words });
    }
    const tally = [...counts.values()].map(({ n, words }) => `${n} ${n > 1 ? words[1] : words[0]}`).join(', ');
    const still = again.length > 0 ? `${again.length} finding${again.length > 1 ? 's' : ''} named by an earlier check still stand${again.length > 1 ? '' : 's'}: ${tally}.` : '';
    const body = all.length === 0 ? findings.filter((l) => l.trim() !== '').join('\n')
      : fresh.length === 0 && again.length === 0 ? 'nothing new and no fault stands; the notes on spacing and symmetry are as an earlier check gave them.'
        : `${fresh.length === 0 ? 'nothing new. ' : ''}${[...fresh, still].filter(Boolean).join('\n')}`;
    return new Outcome({ ok: !result.isError, text: `check ${r.toString()}: ${body}` });
  }

  async function view(target?: unknown, opts: { layer?: string } | string = {}): Promise<Outcome> {
    const r = target === undefined ? region : rectOf(target, 'view(r)');
    const layer = typeof opts === 'string' ? opts : opts.layer;
    const result = await invoke('view_map', { x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2, ...(layer ? { layer } : {}) }, true);
    looked();
    const falls = groundLevels(state(), terrainRectUnder(r)).falls;
    const said = result.image ? result.content.replace(/ view_map layer "ground" shows[^.]*\./, '') : result.content;
    return new Outcome({
      ok: !result.isError, picture: result.image !== undefined, falls,
      text: `view ${r.toString()}${layer ? ` ${layer}` : ''}: ${result.image ? 'picture attached to this result. ' : ''}${said}`,
    });
  }

  async function sites(kind: string, target?: unknown, opts: Record<string, unknown> = {}): Promise<(Cell & { text: string })[] & { text: string }> {
    const r = target === undefined ? region : rectOf(target, 'sites(kind, r)');
    const near = { nearX: r.cx, nearY: r.cy, limit: 10 };
    const id = (opts.id ?? opts.catalogId) as string | undefined;
    const result = kind === 'ramp' ? await invoke('find_ramp_sites', near, true)
      : kind === 'bridge' ? await invoke('find_bridge_sites', { ...near, ...(id ? { catalogId: id } : {}) }, true)
        : kind === 'flat' ? await invoke('find_flat_areas', {
          ...near, ...(id ? { catalogId: id } : { minWidth: Number(opts.w ?? 1), minHeight: Number(opts.h ?? 1) }),
          ...(opts.rot !== undefined ? { rotation: opts.rot } : {}), elevation: Number(opts.level ?? 0),
        }, true)
          : (() => { throw new Error(`sites kind must be ramp, bridge or flat, got ${kind}`); })();
    const found: (Cell & { text: string })[] = [];
    for (const line of result.content.split('\n')) {
      for (const m of line.matchAll(/\((\d+),(\d+)\)([^()\n]*)/g)) {
        const c = { x: Number(m[1]), y: Number(m[2]) };
        if (!r.contains(c)) continue;
        const text = `${pt(c)}${kind === 'flat' ? '' : m[3]!.trimEnd()}`;
        found.push({ ...c, text, toString: () => text } as Cell & { text: string });
      }
    }
    // The list answers .text as every other reader's result does: its sites a line each.
    // The search names a stair by its upper end, which lies beyond r where r stops on the step: a "none" there would hide the step.
    const steps = kind === 'ramp' && found.length === 0 ? ledges(r).filter((l) => l.stairs.length === 0).length : 0;
    const says = found.length > 0 ? found.map((f) => f.text).join('\n')
      : steps > 0 ? `no ramp site whose upper end lies in ${r.toString()}, but the ground steps here: ledges(r) names ${steps === 1 ? 'the step' : `${steps} steps`} and stair(ledge) sets a stair on one`
        : `no ${kind} site in ${r.toString()}`;
    return Object.assign(found, { text: says });
  }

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

  return { forgetLandings, at, whyNot, look, free, arrival, entries, site, bare, frontOf, uprightPlace, acrossLine, firm, open, check, view, sites,
    levels, climbed, ledges, stairEnds, isLedge, landings, landingUnder, offLandings, stairBars };
}

export type Reading = ReturnType<typeof createReading>;
