/**
 * The ground as a script reads it: one cell, a rectangle as text, the selection as a site with what arrives at its
 * edges, the levels and the steps between them, the room kept for each stair, and the checks and searches the tools answer.
 */
import { cellKey } from '../../../../core/grid/rect';
import { ROTATION_FACING } from '../../../../core/grid/directions';
import { isBuildableZone } from '../../../../core/game/zones';
import { isCoatingItem, standsOnCoating } from '../../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { getObjectIndex } from '../../../../state/objects/object-index';
import { hasGate } from '../../../../state/objects/object-geometry';
import { groundUnder, hasFront, regionTokens, REGION_CAP } from '../../reading/serialize';
import { terrainRectUnder } from '../../cells';
import { groundLevels } from '../../../../view/map2d/capture/ground-levels';
import { landmarkName, zoneName } from '../../reading/game-terms';
import { fixedLandmarks, standingLines } from '../../reading/standing';
import { Rect, boundsOf, type Cell } from '../kit';
import { Outcome } from '../outcome';
import { pt, unique, type Side } from '../sides';
import type { KitContext } from '../context';
import { createCheck } from './check';
import { createRelief } from './relief';
import { SCRIPT_LOOK_ATTACHED } from '../../../core/loop/request/nudges';

export interface Entry { side: Side; rect: Rect; wide: number; paving: string }

/** The ground readers of one run, with the landings they keep until a write moves them. */
export function createReading(ctx: KitContext) {
  const { state, guard, region, cellsIn, looked, session, selected, deps, rectOf, invoke } = ctx;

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

  async function view(target?: unknown, opts: { layer?: string } | string = {}): Promise<Outcome> {
    const r = target === undefined ? region : rectOf(target, 'view(r)');
    const layer = typeof opts === 'string' ? opts : opts.layer;
    const result = await invoke('view_map', { x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2, ...(layer ? { layer } : {}) }, true);
    looked();
    const falls = groundLevels(state(), terrainRectUnder(r)).falls;
    const said = result.image ? result.content.replace(/ view_map layer "ground" shows[^.]*\./, '') : result.content;
    return new Outcome({
      ok: !result.isError, picture: result.image !== undefined, falls,
      text: `view ${r.toString()}${layer ? ` ${layer}` : ''}: ${result.image ? `${SCRIPT_LOOK_ATTACHED} ` : ''}${said}`,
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

  const relief = createRelief(ctx, { at, firm, frontOf });
  const { forgetLandings, levels, climbed, ledges, stairEnds, isLedge, landings, landingUnder, offLandings, stairBars } = relief;
  const check = createCheck(ctx, at);

  return { forgetLandings, at, whyNot, look, free, arrival, entries, site, bare, frontOf, uprightPlace, acrossLine, firm, open, check, view, sites,
    levels, climbed, ledges, stairEnds, isLedge, landings, landingUnder, offLandings, stairBars };
}

export type Reading = ReturnType<typeof createReading>;
